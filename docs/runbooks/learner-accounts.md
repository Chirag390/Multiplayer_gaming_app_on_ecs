# Runbook - Learner Accounts: the Self-hosted Data Store

For AWS accounts that cannot create RDS or ElastiCache. Everything else in the deployment stays the same: the VPC, CloudFront, ALB, ECS Fargate, the Jenkins pipeline, rolling deploys, the circuit breaker and one-click rollback.

## 1. What changes

```mermaid
flowchart LR
  subgraph managed["data_store = managed (your account)"]
    direction TB
    t1["ECS tasks"] --> rds[("RDS PostgreSQL")]
    t1 --> ec[("ElastiCache Redis")]
  end
  subgraph ec2["data_store = ec2 (learner accounts)"]
    direction TB
    t2["ECS tasks"] --> host["EC2 data host<br/>Docker: postgres:16, redis:7<br/>data on its own EBS volume"]
  end
  managed ~~~ ec2
```

| | managed | ec2 |
|---|---|---|
| PostgreSQL | RDS, TLS verified against the RDS certificate | `postgres:16-alpine` in Docker, TLS with a self-signed certificate (encrypted, not verified) |
| Redis | ElastiCache, TLS + AUTH token | `redis:7-alpine` in Docker, password, inside the VPC only |
| Who can connect | Only the api and game security groups | Exactly the same: the data host carries the rds and redis security groups |
| Server failure | Managed (Multi-AZ in prod) | Automatic EC2 recovery onto new hardware: same IP, same data volume, a few minutes |
| Backups | RDS automated backups + a snapshot before every migration | Daily EBS snapshots (7 kept) + a `pg_dump` to S3 before every migration (30 days) |
| Patching | AWS | You: replace the instance; the data volume survives |
| Cost (dev) | about 0.80 USD a day | about 0.55 USD a day (t3.small + 2 volumes) |
| Application code | unchanged | unchanged: it only sees `DATABASE_URL` and `REDIS_URL` |

Bad code is handled identically in both: the circuit breaker, `ROLLBACK_TO_TAG`, and (prod) blue-green do not involve the database at all.

## 2. Use it

In `infra/terraform/envs/dev/terraform.tfvars`:

```hcl
data_store = "ec2"
```

Then plan and apply as usual (`docs/runbooks/phase-07-09-aws-jenkins.md`, section 4). The plan creates `module.selfhosted_data[0]` (EC2 instance, data volume, security group, IAM role, backups bucket, recovery alarm, snapshot policy) and no RDS or ElastiCache.

The first boot takes 2 to 4 minutes after the instance starts: it installs Docker, prepares the volume, and starts both containers. The pipeline's Migrate stage needs PostgreSQL up, so wait for it before the first build:

```powershell
$id = terraform output -raw data_host_instance_id
aws ssm start-session --target $id
```

Inside the session:

```bash
sudo tail -5 /var/log/neon-data-setup.log     # ends with: neon data host ready
sudo docker ps                                 # neon-postgres and neon-redis, Up
sudo docker exec -it neon-postgres psql -U neon_app -d neon_arena -c '\dt'
exit
```

`aws ssm start-session` needs the Session Manager plugin for the AWS CLI on your laptop. There is no SSH key and no open port 22: access is through IAM.

## 3. Backups and restoring

Every normal pipeline run now has a Backup database stage before Migrate:

```
==> pg_dump on the data host i-0abc... -> s3://neon-arena-dev-db-backups-<account>/backups/dev-3f9c2a1b7d4e-20261116-101200.sql.gz
==> Backup ready: s3://...
```

When a migration has broken the data, restore the backup taken just before it, then roll the code back:

```bash
export DEPLOY_ENV=dev AWS_REGION=ap-south-1
bash ci/scripts/restore-db.sh                                  # lists the backups
BACKUP=backups/dev-3f9c2a1b7d4e-20261116-101200.sql.gz CONFIRM=yes bash ci/scripts/restore-db.sh
```

Then in Jenkins: Build with Parameters, `ROLLBACK_TO_TAG` = the tag that matches the backup (it is in the file name). The dump drops and recreates every table, so the database returns exactly to its state before the bad migration.

These scripts run from bash with AWS credentials: the Jenkins host, WSL, or Git Bash on Windows.

### The managed equivalent (RDS)

The Backup stage creates a snapshot named `<db>-pre-<tag>-<time>`. To go back to it, restore it as a new instance and point the application at it:

```powershell
aws rds restore-db-instance-from-db-snapshot --db-instance-identifier neon-arena-dev-restored `
  --db-snapshot-identifier <snapshot> --db-subnet-group-name neon-arena-dev `
  --vpc-security-group-ids <rds security group id> --db-parameter-group-name neon-arena-dev-pg16
aws rds wait db-instance-available --db-instance-identifier neon-arena-dev-restored
```

Update the host in the `neon-arena/dev/database_url` secret to the new endpoint, run `aws ecs update-service --force-new-deployment` for api and game, and roll the code back. Afterwards, bring Terraform back in line (import the restored instance or restore again under the original name). That is more work than the self-hosted restore, which is one reason teams test restores regularly.

## 4. Watch-outs

- Changing the user data (in `modules/selfhosted-data`) replaces the instance on the next apply. The data volume is detached and reattached, so data survives, but the database is down for the few minutes of the replacement.
- The host lives in one Availability Zone. If that whole zone fails, the database is down until it returns; RDS Multi-AZ would fail over. That is the main trade-off, and it is acceptable for dev and practice.
- Do not switch an environment that already holds data from `managed` to `ec2` (or back) without moving the data first: Terraform would create the new store empty and delete the old one.

## 5. If other services are blocked too

This option removes RDS and ElastiCache. The rest of the design also needs: VPC with a NAT Gateway, EC2, ECS Fargate, ECR, an ALB, CloudFront and S3, Secrets Manager, SSM Parameter Store, CloudWatch, IAM roles, and one IAM user for Jenkins. If a learner account blocks any of these, note the exact error from `terraform apply` (it names the denied action) and adapt that module the same way.
