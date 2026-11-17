#!/usr/bin/env bash
# Rolling deployment of the api and game services to the new image.
#
# ECS starts new tasks next to the old ones (maximum 200%), waits for them to pass the load
# balancer health check, then drains and stops the old ones (minimum healthy 100%): players
# never see a gap. If the new tasks keep failing, the deployment circuit breaker rolls back
# to the previous revision by itself; this script notices that and fails the build.
source "$(dirname "$0")/common.sh"
load_settings

deploy() { # service family container repo desired_count
  local service="$1" family="$2" container="$3" repo="$4" desired="$5" task_def current
  image_in_ecr "$repo" "$IMAGE_TAG" || fail "$repo:$IMAGE_TAG is not in ECR"
  task_def="$(register_with_image "$family" "$container" "$repo:$IMAGE_TAG")"
  current="$(aws ecs describe-services --cluster "$CLUSTER" --services "$service" --query 'services[0].desiredCount' --output text)"
  local extra=()
  # The very first deployment: Terraform created the service with 0 tasks (no image existed yet).
  if [ "$current" = "0" ]; then extra=(--desired-count "$desired"); fi
  log "Deploying $service -> $task_def"
  aws ecs update-service --cluster "$CLUSTER" --service "$service" --task-definition "$task_def" \
    ${extra[@]+"${extra[@]}"} --query 'service.deployments[0].rolloutState' --output text >/dev/null
  printf -v "DEPLOYED_${container^^}" '%s' "$task_def"
}

deploy "$API_SERVICE"  "$API_FAMILY"  api  "$API_REPO"  "$API_DESIRED_COUNT"
deploy "$GAME_SERVICE" "$GAME_FAMILY" game "$GAME_REPO" "$GAME_DESIRED_COUNT"

log "Waiting for both services to become stable (new tasks healthy, old tasks drained)"
aws ecs wait services-stable --cluster "$CLUSTER" --services "$API_SERVICE" "$GAME_SERVICE" \
  || fail "the services did not stabilise in 10 minutes. Check the ECS service events and the task logs."

verify() { # service expected_task_def
  local primary
  primary="$(aws ecs describe-services --cluster "$CLUSTER" --services "$1" --output json \
    | jq -r '.services[0].deployments[] | select(.status=="PRIMARY") | "\(.taskDefinition) \(.rolloutState)"')"
  echo "$1: $primary"
  [ "${primary%% *}" = "$2" ] || fail "$1 is running ${primary%% *}, not $2: the circuit breaker rolled the deployment back"
}
verify "$API_SERVICE"  "$DEPLOYED_API"
verify "$GAME_SERVICE" "$DEPLOYED_GAME"
log "Both services are running $IMAGE_TAG"
