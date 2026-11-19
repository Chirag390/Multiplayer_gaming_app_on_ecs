#!/usr/bin/env bash
# Publishes the web build to S3 behind CloudFront. The files come out of the web image built
# and scanned earlier, so what is served is exactly what was tested.
source "$(dirname "$0")/common.sh"
load_settings
image="$WEB_REPO:$IMAGE_TAG"
if ! docker image inspect "$image" >/dev/null 2>&1; then
  ecr_login
  docker pull --platform "$(docker_platform)" "$image"   # rollback: the image was built by an earlier run
fi

out="web-dist"
rm -rf "$out"
# The image has no program to run (it is only files), so docker create is given a placeholder
# command. The container is never started; it only lets docker cp read the files.
container="$(docker create "$image" files-only)"
docker cp "$container:/usr/share/nginx/html" "$out"
docker rm "$container" >/dev/null

log "Uploading to s3://$SITE_BUCKET"
# Hashed assets never change: cache for a year. Old ones are kept, because players who loaded
# the previous version may still request its lazily loaded files.
aws s3 sync "$out/assets" "s3://$SITE_BUCKET/assets" --exclude "*.map" \
  --cache-control "public, max-age=31536000, immutable" --only-show-errors
aws s3 sync "$out" "s3://$SITE_BUCKET" --exclude "assets/*" --exclude "index.html" --exclude "*.map" \
  --cache-control "public, max-age=300" --only-show-errors
# index.html last, and never cached, so it only ever points at files that are already uploaded.
aws s3 cp "$out/index.html" "s3://$SITE_BUCKET/index.html" \
  --cache-control "no-cache" --content-type "text/html; charset=utf-8" --only-show-errors

log "Invalidating index.html in CloudFront"
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/index.html" "/" \
  --query 'Invalidation.[Id,Status]' --output text
rm -rf "$out"
