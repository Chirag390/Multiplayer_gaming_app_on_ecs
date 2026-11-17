#!/usr/bin/env bash
# Blue-green deployment of api and game through CodeDeploy (prod, Phase 10).
#
# For each service CodeDeploy starts a complete new task set (green) in the second target group,
# waits until it is healthy, then switches the ALB rule from blue to green in one step. The old
# blue tasks keep running for a few minutes (game: until live matches have finished), then stop.
# If the deployment fails, or the 5xx alarm fires during it, CodeDeploy switches back to blue.
source "$(dirname "$0")/common.sh"
load_settings

start() { # deployment_group container family repo port -> prints the deployment id
  local group="$1" container="$2" family="$3" repo="$4" port="$5" task_def appspec revision
  image_in_ecr "$repo" "$IMAGE_TAG" || fail "$repo:$IMAGE_TAG is not in ECR"
  task_def="$(register_with_image "$family" "$container" "$repo:$IMAGE_TAG")"
  # The AppSpec tells CodeDeploy which task definition to run and where its traffic goes.
  appspec="$(jq -nc --arg td "$task_def" --arg c "$container" --argjson p "$port" \
    '{version: 0.0, Resources: [{TargetService: {Type: "AWS::ECS::Service",
      Properties: {TaskDefinition: $td, LoadBalancerInfo: {ContainerName: $c, ContainerPort: $p}}}}]}')"
  revision="$(jq -nc --arg content "$appspec" '{revisionType: "AppSpecContent", appSpecContent: {content: $content}}')"
  aws deploy create-deployment \
    --application-name "$CODEDEPLOY_APP" \
    --deployment-group-name "$group" \
    --revision "$revision" \
    --description "Jenkins build ${BUILD_NUMBER:-manual}: $IMAGE_TAG" \
    --query deploymentId --output text
}

log "Starting blue-green deployments of $IMAGE_TAG"
api_id="$(start "$API_DEPLOYMENT_GROUP" api "$API_FAMILY" "$API_REPO" 3000)"
game_id="$(start "$GAME_DEPLOYMENT_GROUP" game "$GAME_FAMILY" "$GAME_REPO" 3001)"
echo "api:  $api_id"
echo "game: $game_id"
echo "Watch them in the console: CodeDeploy > Applications > $CODEDEPLOY_APP > Deployments"

wait_for() { # name deployment_id
  local status info
  if aws deploy wait deployment-successful --deployment-id "$2"; then
    echo "$1: deployment succeeded, traffic is on the new version"
    return 0
  fi
  info="$(aws deploy get-deployment --deployment-id "$2" --output json)"
  status="$(jq -r '.deploymentInfo.status' <<< "$info")"
  echo "$1: deployment $status: $(jq -r '.deploymentInfo.errorInformation.message // "no message"' <<< "$info")"
  [ "$(jq -r '.deploymentInfo.rollbackInfo.rollbackDeploymentId // empty' <<< "$info")" ] \
    && echo "$1: CodeDeploy rolled back automatically; players stayed on the previous version"
  return 1
}

failed=0
wait_for api "$api_id" || failed=1
wait_for game "$game_id" || failed=1
[ "$failed" -eq 0 ] || fail "blue-green deployment failed (see the CodeDeploy console for each step)"
log "Both services are running $IMAGE_TAG"
