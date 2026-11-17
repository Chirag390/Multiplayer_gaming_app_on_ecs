# Security groups (docs/06, section 2). Rules point at other security groups, not IP ranges,
# so they stay correct as tasks come and go. Nothing accepts traffic from 0.0.0.0/0.
# Rules are separate resources (not inline blocks) so groups can reference each other freely.

# AWS publishes the address ranges CloudFront uses to reach origins as a managed prefix list.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "alb" {
  name        = "${var.name}-alb"
  description = "ALB: HTTP from CloudFront only"
  vpc_id      = var.vpc_id
  tags        = { Name = "${var.name}-alb" }
}

resource "aws_security_group" "api" {
  name        = "${var.name}-api-tasks"
  description = "API tasks: 3000 from the ALB"
  vpc_id      = var.vpc_id
  tags        = { Name = "${var.name}-api-tasks" }
}

resource "aws_security_group" "game" {
  name        = "${var.name}-game-tasks"
  description = "Game tasks: 3001 from the ALB"
  vpc_id      = var.vpc_id
  tags        = { Name = "${var.name}-game-tasks" }
}

resource "aws_security_group" "rds" {
  name        = "${var.name}-rds"
  description = "PostgreSQL: 5432 from the api and game tasks"
  vpc_id      = var.vpc_id
  tags        = { Name = "${var.name}-rds" }
}

resource "aws_security_group" "redis" {
  name        = "${var.name}-redis"
  description = "Redis: 6379 from the api and game tasks"
  vpc_id      = var.vpc_id
  tags        = { Name = "${var.name}-redis" }
}

# ---- ALB ----
# A request that skips CloudFront and goes straight to the ALB's DNS name is dropped here.
resource "aws_vpc_security_group_ingress_rule" "alb_from_cloudfront" {
  security_group_id = aws_security_group.alb.id
  description       = "HTTP from CloudFront edge locations"
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
}

resource "aws_vpc_security_group_egress_rule" "alb_to_api" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.api.id
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
}

resource "aws_vpc_security_group_egress_rule" "alb_to_game" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.game.id
  ip_protocol                  = "tcp"
  from_port                    = 3001
  to_port                      = 3001
}

# ---- tasks ----
resource "aws_vpc_security_group_ingress_rule" "api_from_alb" {
  security_group_id            = aws_security_group.api.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
}

resource "aws_vpc_security_group_ingress_rule" "game_from_alb" {
  security_group_id            = aws_security_group.game.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = 3001
  to_port                      = 3001
}

locals {
  tasks = {
    api  = aws_security_group.api.id
    game = aws_security_group.game.id
  }
}

# HTTPS out (through NAT): ECR image pulls, Secrets Manager, CloudWatch Logs.
resource "aws_vpc_security_group_egress_rule" "tasks_https" {
  for_each          = local.tasks
  security_group_id = each.value
  description       = "HTTPS to AWS APIs"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "tasks_postgres" {
  for_each                     = local.tasks
  security_group_id            = each.value
  referenced_security_group_id = aws_security_group.rds.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "tasks_redis" {
  for_each                     = local.tasks
  security_group_id            = each.value
  referenced_security_group_id = aws_security_group.redis.id
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
}

# ---- data stores: inbound from the tasks only, no outbound rules at all ----
resource "aws_vpc_security_group_ingress_rule" "rds_from_tasks" {
  for_each                     = local.tasks
  security_group_id            = aws_security_group.rds.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_ingress_rule" "redis_from_tasks" {
  for_each                     = local.tasks
  security_group_id            = aws_security_group.redis.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
}
