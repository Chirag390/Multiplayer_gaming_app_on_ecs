# modules/rds

PostgreSQL 16 on RDS in the database subnets: encrypted, TLS required (`rds.force_ssl`), slow-query logging, generated master password. Dev: db.t4g.micro single-AZ; prod: Multi-AZ with deletion protection.
