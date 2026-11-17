#!/usr/bin/env bash
# Shared by every pipeline step:  source "$(dirname "$0")/common.sh"
#
# Settings come from SSM Parameter Store (/neon-arena/<env>/deploy/*), written by Terraform,
# so nothing environment-specific is pasted into Jenkins: cluster, subnets, repositories ...
# Needs on the agent: bash 4+, git, docker, aws CLI v2, jq, curl.

set -euo pipefail

: "${PROJECT:=neon-arena}"
: "${DEPLOY_ENV:=dev}"
: "${AWS_REGION:=ap-south-1}"
export PROJECT DEPLOY_ENV AWS_REGION
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""          # never open a pager in CI
export DOCKER_BUILDKIT=1

log()  { printf '\n==> %s\n' "$*"; }
fail() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "'$1' is not installed on this agent (see ci/README.md)"; }

# The image tag is the commit: immutable in ECR, and it says exactly which code is running.
if [ -z "${IMAGE_TAG:-}" ]; then
  IMAGE_TAG="$(git rev-parse --short=12 HEAD)"
fi
export IMAGE_TAG

# Turns /neon-arena/dev/deploy/api_service into the shell variable API_SERVICE, and so on.
load_settings() {
  local path="/${PROJECT}/${DEPLOY_ENV}/deploy" out name value key
  out="$(aws ssm get-parameters-by-path --path "$path" --query 'Parameters[].[Name,Value]' --output text)" \
    || fail "cannot read SSM parameters under $path (credentials? region $AWS_REGION?)"
  [ -n "$out" ] || fail "no deploy settings under $path. Run terraform apply for '$DEPLOY_ENV' first."
  while IFS=$'\t' read -r name value; do
    key="$(basename "$name" | tr '[:lower:]' '[:upper:]')"
    printf -v "$key" '%s' "$value"
    export "${key?}"
  done <<< "$out"
}

registry_of() { echo "${1%%/*}"; }    # 123.dkr.ecr.ap-south-1.amazonaws.com/neon-arena/api -> registry
repo_name_of() { echo "${1#*/}"; }    # ... -> neon-arena/api

ecr_login() {
  aws ecr get-login-password | docker login --username AWS --password-stdin "$(registry_of "$API_REPO")" >/dev/null
}

image_in_ecr() { # repo_url tag
  aws ecr describe-images --repository-name "$(repo_name_of "$1")" --image-ids "imageTag=$2" >/dev/null 2>&1
}

docker_platform() {
  if [ "${CPU_ARCHITECTURE:-X86_64}" = "ARM64" ]; then echo linux/arm64; else echo linux/amd64; fi
}

# Copies the newest revision of a task definition family, swaps one container's image, and
# registers the result as a new revision. Taking the newest revision (not the one running)
# means changes made by terraform apply (new env vars, sizes) go out with the next deploy.
register_with_image() { # family container image -> prints the new task definition ARN
  local family="$1" container="$2" image="$3" current next
  current="$(mktemp)"; next="$(mktemp)"
  aws ecs describe-task-definition --task-definition "$family" --query taskDefinition --output json > "$current"
  jq --arg c "$container" --arg img "$image" '
      .containerDefinitions |= map(if .name == $c then .image = $img else . end)
    | {family, taskRoleArn, executionRoleArn, networkMode, containerDefinitions, volumes,
       placementConstraints, requiresCompatibilities, cpu, memory, runtimePlatform}
    | with_entries(select(.value != null))' "$current" > "$next"
  aws ecs register-task-definition --cli-input-json "file://$next" \
    --query taskDefinition.taskDefinitionArn --output text
  rm -f "$current" "$next"
}
