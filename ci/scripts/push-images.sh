#!/usr/bin/env bash
# Pushes the images to ECR. Tags are immutable there, so a tag that already exists (a re-run of
# the same commit) is left alone instead of failing the build.
source "$(dirname "$0")/common.sh"
load_settings
ecr_login
for repo in "$API_REPO" "$GAME_REPO" "$WEB_REPO"; do
  if image_in_ecr "$repo" "$IMAGE_TAG"; then
    log "$repo:$IMAGE_TAG is already in ECR (same commit pushed before): skipping"
  else
    log "Pushing $repo:$IMAGE_TAG"
    docker push "$repo:$IMAGE_TAG"
  fi
done
