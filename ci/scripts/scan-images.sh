#!/usr/bin/env bash
# Trivy scans each image for known vulnerabilities and for secrets baked into layers.
# Report HIGH and CRITICAL; fail the pipeline on CRITICAL issues that have a fix available.
source "$(dirname "$0")/common.sh"
load_settings
: "${TRIVY_IMAGE:=aquasec/trivy:latest}"
: "${TRIVY_FAIL_ON:=CRITICAL}"

# Accepted findings live in .trivyignore at the repo root (mounted into the Trivy container).
TRIVY_IGNORE="$(cd "$(dirname "$0")/../.." && pwd)/.trivyignore"

trivy() {
  docker run --rm \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v neon-arena-trivy-cache:/root/.cache \
    -v "$TRIVY_IGNORE:/.trivyignore:ro" \
    "$TRIVY_IMAGE" "$@" --ignorefile /.trivyignore
}

status=0
for repo in "$API_REPO" "$GAME_REPO" "$WEB_REPO"; do
  image="$repo:$IMAGE_TAG"
  log "Scanning $image"
  trivy image --quiet --scanners vuln,secret --severity HIGH,CRITICAL --format table "$image"
  if ! trivy image --quiet --scanners vuln,secret --severity "$TRIVY_FAIL_ON" --ignore-unfixed --exit-code 1 --format table "$image" >/dev/null; then
    echo "!! $image has $TRIVY_FAIL_ON findings with a fix available"
    status=1
  fi
done
[ "$status" -eq 0 ] || fail "image scan failed: fix or upgrade the packages listed above"
