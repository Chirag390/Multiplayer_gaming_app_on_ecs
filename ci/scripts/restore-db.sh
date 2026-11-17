#!/usr/bin/env bash
# Restores a pg_dump backup onto the self-hosted data host (data_store = ec2). Run by hand,
# after a migration went wrong:
#
#   export DEPLOY_ENV=dev AWS_REGION=ap-south-1
#   bash ci/scripts/restore-db.sh                         # lists the backups
#   BACKUP=backups/dev-3f9c2a1b7d4e-20261116-1012.sql.gz CONFIRM=yes bash ci/scripts/restore-db.sh
#
# Then roll the code back to the matching version with ROLLBACK_TO_TAG in Jenkins.
# (Managed RDS: restore the "<db>-pre-<tag>-..." snapshot instead; see docs/runbooks/learner-accounts.md.)
source "$(dirname "$0")/common.sh"
load_settings
[ "${DATA_STORE:-}" = "ec2" ] || fail "this script restores the self-hosted data host; data_store here is '${DATA_STORE:-managed}'"

if [ -z "${BACKUP:-}" ]; then
  log "Backups in s3://$BACKUP_BUCKET (newest last). Pick one and run again with BACKUP=<key> CONFIRM=yes"
  aws s3 ls "s3://$BACKUP_BUCKET/backups/" | sort | tail -20
  exit 0
fi
[ "${CONFIRM:-}" = "yes" ] || fail "this REPLACES the current database with $BACKUP. Run again with CONFIRM=yes"

log "Restoring s3://$BACKUP_BUCKET/$BACKUP onto $DATA_HOST_INSTANCE_ID"
script="set -euo pipefail
aws s3 cp 's3://${BACKUP_BUCKET}/${BACKUP}' - --region '${AWS_REGION}' | gunzip \
  | docker exec -i neon-postgres sh -c 'psql -v ON_ERROR_STOP=1 -q -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\"'
echo restored"
command_id="$(aws ssm send-command \
  --instance-ids "$DATA_HOST_INSTANCE_ID" \
  --document-name AWS-RunShellScript \
  --comment "restore $BACKUP" \
  --parameters "$(jq -nc --arg s "$script" '{commands: [$s]}')" \
  --query 'Command.CommandId' --output text)"
aws ssm wait command-executed --command-id "$command_id" --instance-id "$DATA_HOST_INSTANCE_ID" || true
result="$(aws ssm get-command-invocation --command-id "$command_id" --instance-id "$DATA_HOST_INSTANCE_ID" --output json)"
jq -r '.StandardOutputContent // ""' <<< "$result"
[ "$(jq -r '.Status' <<< "$result")" = "Success" ] || { jq -r '.StandardErrorContent // ""' <<< "$result" >&2; fail "restore failed"; }
log "Database restored from $BACKUP. Now roll the code back with ROLLBACK_TO_TAG."
