#!/usr/bin/env bash
# Lint, typecheck, unit and integration tests, and a dependency audit, inside a throwaway
# image build. No bind mounts, so it works whether Jenkins runs on the host or in a container.
source "$(dirname "$0")/common.sh"
log "Lint, typecheck, tests and npm audit"
docker build --progress=plain -f ci/test.Dockerfile -t "neon-arena-test:${IMAGE_TAG}" .
docker rmi "neon-arena-test:${IMAGE_TAG}" >/dev/null 2>&1 || true
