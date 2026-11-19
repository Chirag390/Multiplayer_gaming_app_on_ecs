#!/usr/bin/env bash
# Builds the three images, tagged with the commit, for the CPU architecture ECS runs.
source "$(dirname "$0")/common.sh"
load_settings
platform="$(docker_platform)"
revision="$(git rev-parse HEAD)"

build() { # name dockerfile repo [extra docker build flags]
  log "Building $1 ($platform) -> $3:$IMAGE_TAG"
  docker build --platform "$platform" \
    --label "org.opencontainers.image.revision=$revision" \
    --label "org.opencontainers.image.source=neon-arena" \
    "${@:4}" -f "$2" -t "$3:$IMAGE_TAG" .
}

build api  services/api/Dockerfile  "$API_REPO"
build game services/game/Dockerfile "$GAME_REPO"
# The site stage: only the built files. S3 serves them in AWS, so no web server is shipped.
build web  apps/web/Dockerfile      "$WEB_REPO" --target site
docker image ls --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' | grep -E "$IMAGE_TAG|REPOSITORY"
