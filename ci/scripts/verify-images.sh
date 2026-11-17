#!/usr/bin/env bash
# Promotion check: prod deploys only images that already exist in ECR, built and tested by the
# dev pipeline. Nothing is rebuilt for production (ADR 0012).
source "$(dirname "$0")/common.sh"
load_settings
log "Checking that $IMAGE_TAG exists for all three images"
for repo in "$API_REPO" "$GAME_REPO" "$WEB_REPO"; do
  image_in_ecr "$repo" "$IMAGE_TAG" || fail "$repo:$IMAGE_TAG is not in ECR. Deploy it to dev first."
  echo "found $repo:$IMAGE_TAG"
done
