# Redis on ElastiCache (docs/06, section 5): cluster mode disabled (ADR 0004), encrypted at
# rest and in transit (clients use rediss://), and an AUTH token on top of network isolation.

resource "random_password" "auth" {
  length  = 40
  special = false # ElastiCache allows only some symbols; letters and digits are always safe in a URL
}

resource "aws_elasticache_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.db_subnet_ids
}

resource "aws_elasticache_replication_group" "this" {
  replication_group_id = var.name
  description          = "Neon Arena rooms, relay, rate limits and caches"
  engine               = "redis"
  engine_version       = "7.1"
  node_type            = var.node_type
  parameter_group_name = "default.redis7"
  port                 = 6379

  # 1 node in dev. 2 or more in prod, with automatic failover to the replica.
  num_cache_clusters         = var.node_count
  automatic_failover_enabled = var.node_count > 1
  multi_az_enabled           = var.node_count > 1

  subnet_group_name  = aws_elasticache_subnet_group.this.name
  security_group_ids = [var.redis_sg_id]

  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = random_password.auth.result

  snapshot_retention_limit = 0 # nothing in Redis needs a backup (docs/03)
  apply_immediately        = true
}
