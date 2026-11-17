# ADR 0013 - A self-hosted data store option for restricted accounts

Status: Accepted

## Context

Learner AWS accounts cannot create RDS or ElastiCache. Without them, learners who follow the project get stuck at `terraform apply`. The application only needs a PostgreSQL URL and a Redis URL; it does not depend on either managed service.

## Decision

- `envs/dev` has a `data_store` variable: `managed` (RDS + ElastiCache, the default) or `ec2` (one EC2 instance running PostgreSQL 16 and Redis 7 in Docker, `modules/selfhosted-data`).
- The data host sits in a private app subnet, carries the existing rds and redis security groups (so only the tasks can connect), is reached only through SSM Session Manager, keeps its data on a separate encrypted EBS volume, recovers automatically onto new hardware, and has daily EBS snapshots.
- PostgreSQL on the host uses TLS with a self-signed certificate (`sslmode=no-verify`: encrypted, not verified). Redis uses a password inside the VPC.
- Every pipeline run backs up the database before migrating: an RDS snapshot (managed) or a `pg_dump` to S3 through SSM Run Command (ec2). `ci/scripts/restore-db.sh` restores a dump. This is added for both data stores, because code rollback alone cannot undo a migration.
- Production stays on managed services.

## Consequences

- The project works end to end in accounts without RDS or ElastiCache, with no application changes.
- The self-hosted store has no Multi-AZ failover; a zone failure takes the database down until the zone returns.
- Patching the data host is the operator's job (replace the instance; data survives on its volume).
- `moved` blocks keep environments applied before this change on their existing RDS and ElastiCache.
