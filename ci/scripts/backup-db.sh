#!/usr/bin/env bash
# Backs up the database right before migrations run, so a migration that goes wrong can be
# undone. Code is rolled back with ROLLBACK_TO_TAG; the database is rolled back from this.
#
#   data_store = managed  ->  an RDS snapshot named after the release
#   data_store = ec2      ->  pg_dump on the data host (through SSM Run Command, no SSH),
#                             gzipped to s3://<backup bucket>/backups/
source "$(dirname "$0")/common.sh"
load_settings
stamp="$(date -u +%Y%m%d-%H%M%S)"

case "${DATA_STORE:-managed}" in
  managed)
    snapshot="${RDS_IDENTIFIER}-pre-${IMAGE_TAG}-${stamp}"
    log "Snapshotting RDS instance $RDS_IDENTIFIER as $snapshot"
    aws rds create-db-snapshot --db-instance-identifier "$RDS_IDENTIFIER" \
      --db-snapshot-identifier "$snapshot" --query 'DBSnapshot.Status' --output text
    aws rds wait db-snapshot-available --db-snapshot-identifier "$snapshot" \
      || fail "the snapshot did not complete"
    log "Backup ready: RDS snapshot $snapshot"
    ;;

  ec2)
    key="backups/${DEPLOY_ENV}-${IMAGE_TAG}-${stamp}.sql.gz"
    log "pg_dump on the data host $DATA_HOST_INSTANCE_ID -> s3://$BACKUP_BUCKET/$key"
    # --clean --if-exists: the dump drops and recreates each object, so restoring it returns the
    # database to exactly this state. The container's own environment supplies user and database.
    script="set -euo pipefail
docker exec neon-postgres sh -c 'pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --clean --if-exists --no-owner' \
  | gzip | aws s3 cp - 's3://${BACKUP_BUCKET}/${key}' --region '${AWS_REGION}'
aws s3 ls 's3://${BACKUP_BUCKET}/${key}' --region '${AWS_REGION}'"
    command_id="$(aws ssm send-command \
      --instance-ids "$DATA_HOST_INSTANCE_ID" \
      --document-name AWS-RunShellScript \
      --comment "pre-migration backup $IMAGE_TAG" \
      --parameters "$(jq -nc --arg s "$script" '{commands: [$s]}')" \
      --query 'Command.CommandId' --output text)"
    aws ssm wait command-executed --command-id "$command_id" --instance-id "$DATA_HOST_INSTANCE_ID" || true
    result="$(aws ssm get-command-invocation --command-id "$command_id" --instance-id "$DATA_HOST_INSTANCE_ID" --output json)"
    jq -r '.StandardOutputContent // ""' <<< "$result"
    if [ "$(jq -r '.Status' <<< "$result")" != "Success" ]; then
      jq -r '.StandardErrorContent // ""' <<< "$result" >&2
      fail "backup failed on the data host (is the SSM agent online? aws ssm describe-instance-information)"
    fi
    log "Backup ready: s3://$BACKUP_BUCKET/$key"
    ;;

  *) fail "unknown data_store '${DATA_STORE:-}'" ;;
esac
