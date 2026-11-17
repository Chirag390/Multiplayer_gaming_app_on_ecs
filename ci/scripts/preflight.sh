#!/usr/bin/env bash
# Fails fast, with a clear message, if the agent cannot run this pipeline.
source "$(dirname "$0")/common.sh"

log "Tools on this agent"
for tool in git docker aws jq curl; do need "$tool"; done
[ "${BASH_VERSINFO[0]}" -ge 4 ] || fail "bash 4 or newer is required (found $BASH_VERSION)"
git --version
docker version --format 'docker client {{.Client.Version}}, server {{.Server.Version}}' \
  || fail "docker cannot reach its daemon. Is the jenkins user in the docker group?"
aws --version
jq --version

log "AWS identity (region $AWS_REGION)"
aws sts get-caller-identity --output table || fail "no working AWS credentials"

log "Deploy settings for '$DEPLOY_ENV'"
load_settings
echo "cluster:  $CLUSTER"
echo "services: $API_SERVICE, $GAME_SERVICE"
echo "site:     $PUBLIC_URL"
echo "image:    $IMAGE_TAG"
