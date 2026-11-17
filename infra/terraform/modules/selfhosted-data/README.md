# modules/selfhosted-data

PostgreSQL 16 and Redis 7 in Docker on one EC2 instance, for accounts that cannot create RDS or ElastiCache (`data_store = "ec2"` in `envs/dev`, ADR 0013).

- Private app subnet; carries the rds and redis security groups, so only the api and game tasks can connect.
- Data on a separate encrypted EBS volume (`/data`): replacing the instance keeps the data.
- Automatic recovery onto new hardware (instance setting plus a CloudWatch recover alarm).
- Daily EBS snapshots, 7 kept (Data Lifecycle Manager).
- A private S3 bucket for the pg_dump the pipeline takes before every migration (30 days).
- Access only through SSM Session Manager (no SSH key, no open port); IMDSv2 only.
- PostgreSQL TLS with a self-signed certificate (clients use `sslmode=no-verify`); Redis with a password.

First boot (`user_data.sh.tftpl`) installs Docker, prepares the volume and starts both containers; its log is `/var/log/neon-data-setup.log`. Walkthrough: `docs/runbooks/learner-accounts.md`.
