#!/usr/bin/env bash
# Runs database migrations as a one-off ECS task with the new API image (ADR 0008), and waits.
# A failed migration stops the pipeline before any service is updated.
source "$(dirname "$0")/common.sh"
load_settings
image="$API_REPO:$IMAGE_TAG"
image_in_ecr "$API_REPO" "$IMAGE_TAG" || fail "$image is not in ECR"

log "Registering the migration task with $image"
task_def="$(register_with_image "$MIGRATE_FAMILY" migrate "$image")"
echo "$task_def"

log "Running migrations"
run="$(aws ecs run-task \
  --cluster "$CLUSTER" \
  --task-definition "$task_def" \
  --launch-type FARGATE \
  --started-by "jenkins-${BUILD_NUMBER:-manual}" \
  --network-configuration "awsvpcConfiguration={subnets=[$APP_SUBNETS],securityGroups=[$MIGRATE_SG],assignPublicIp=DISABLED}" \
  --output json)"
task_arn="$(jq -r '.tasks[0].taskArn // empty' <<< "$run")"
[ -n "$task_arn" ] || fail "ECS did not start the migration task: $(jq -c '.failures' <<< "$run")"
echo "task: $task_arn"

aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$task_arn"
result="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task_arn" --output json)"
exit_code="$(jq -r '.tasks[0].containers[0].exitCode // "none"' <<< "$result")"
reason="$(jq -r '.tasks[0].stoppedReason // ""' <<< "$result")"

log "Migration output"
aws logs get-log-events --log-group-name "$MIGRATE_LOG_GROUP" \
  --log-stream-name "migrate/migrate/${task_arn##*/}" \
  --query 'events[].message' --output text 2>/dev/null || echo "(no log output found)"

[ "$exit_code" = "0" ] || fail "migration failed (exit code $exit_code). $reason"
log "Migrations applied"
