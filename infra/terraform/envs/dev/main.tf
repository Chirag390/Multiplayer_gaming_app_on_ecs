# Neon Arena, dev environment. This file only wires modules together and picks sizes;
# what each module builds, and why, is explained in the module itself.

locals {
  name = "${var.project}-${var.environment}" # neon-arena-dev
}

data "aws_availability_zones" "available" {
  state = "available"
}

module "networking" {
  source             = "../../modules/networking"
  name               = local.name
  cidr               = "10.20.0.0/16"
  azs                = slice(data.aws_availability_zones.available.names, 0, 2)
  public_cidrs       = ["10.20.0.0/24", "10.20.1.0/24"]
  app_cidrs          = ["10.20.10.0/24", "10.20.11.0/24"]
  db_cidrs           = ["10.20.20.0/24", "10.20.21.0/24"]
  single_nat_gateway = true
}

module "security_groups" {
  source = "../../modules/security-groups"
  name   = local.name
  vpc_id = module.networking.vpc_id
}

module "ecr" {
  source       = "../../modules/ecr"
  project      = var.project
  repositories = ["api", "game", "web"]
  force_delete = true
}

# A random value only CloudFront and the ALB know. The ALB refuses requests without it.
resource "random_password" "origin_secret" {
  length  = 40
  special = false
}

module "alb" {
  source            = "../../modules/alb"
  name              = local.name
  vpc_id            = module.networking.vpc_id
  public_subnet_ids = module.networking.public_subnet_ids
  alb_sg_id         = module.security_groups.alb_sg_id
  origin_secret     = random_password.origin_secret.result
}

# ---- data stores: managed (RDS + ElastiCache) or self-hosted (one EC2), chosen by var.data_store ----
locals {
  managed = var.data_store == "managed"
}

module "rds" {
  source                = "../../modules/rds"
  count                 = local.managed ? 1 : 0
  name                  = local.name
  db_subnet_ids         = module.networking.db_subnet_ids
  rds_sg_id             = module.security_groups.rds_sg_id
  instance_class        = "db.t4g.micro"
  allocated_storage     = 20
  multi_az              = false
  backup_retention_days = 1
  deletion_protection   = false
  skip_final_snapshot   = true
}

module "redis" {
  source        = "../../modules/redis"
  count         = local.managed ? 1 : 0
  name          = local.name
  db_subnet_ids = module.networking.db_subnet_ids
  redis_sg_id   = module.security_groups.redis_sg_id
  node_type     = "cache.t4g.micro"
  node_count    = 1
}

module "selfhosted_data" {
  source        = "../../modules/selfhosted-data"
  count         = local.managed ? 0 : 1
  name          = local.name
  vpc_id        = module.networking.vpc_id
  subnet_id     = module.networking.app_subnet_ids[0]
  instance_type = var.data_host_instance_type
  # The rds and redis security groups already allow 5432 and 6379 from the tasks only.
  extra_security_group_ids = [module.security_groups.rds_sg_id, module.security_groups.redis_sg_id]
  alerts_topic_arn         = module.cloudwatch.alerts_topic_arn
}

# rds and redis gained "count" when the self-hosted option was added. These keep an environment
# applied before that change pointing at the same database and cache, instead of replacing them.
moved {
  from = module.rds
  to   = module.rds[0]
}

moved {
  from = module.redis
  to   = module.redis[0]
}

locals {
  db = local.managed ? {
    address  = module.rds[0].address
    port     = module.rds[0].port
    name     = module.rds[0].db_name
    username = module.rds[0].username
    password = module.rds[0].password
    } : {
    address  = module.selfhosted_data[0].address
    port     = module.selfhosted_data[0].port
    name     = module.selfhosted_data[0].db_name
    username = module.selfhosted_data[0].username
    password = module.selfhosted_data[0].password
  }
  redis_endpoint = local.managed ? module.redis[0].primary_endpoint : module.selfhosted_data[0].redis_endpoint
  redis_password = local.managed ? module.redis[0].auth_token : module.selfhosted_data[0].redis_password
}

module "secrets" {
  source           = "../../modules/secrets"
  name             = "${var.project}/${var.environment}"
  db_address       = local.db.address
  db_port          = local.db.port
  db_name          = local.db.name
  db_username      = local.db.username
  db_password      = local.db.password
  redis_endpoint   = local.redis_endpoint
  redis_auth_token = local.redis_password
  database_sslmode = local.managed ? "verify-full" : "no-verify"
  redis_tls        = local.managed
}

module "iam" {
  source      = "../../modules/iam"
  name        = local.name
  secret_arns = values(module.secrets.arns)
}

module "cloudwatch" {
  source                       = "../../modules/cloudwatch"
  name                         = local.name
  log_retention_days           = 14
  alert_email                  = var.alert_email
  monthly_budget_usd           = var.monthly_budget_usd
  alb_arn_suffix               = module.alb.arn_suffix
  api_target_group_arn_suffix  = module.alb.api_target_group_arn_suffix
  game_target_group_arn_suffix = module.alb.game_target_group_arn_suffix
  rds_identifier               = local.managed ? module.rds[0].identifier : ""
  redis_replication_group_id   = local.managed ? module.redis[0].replication_group_id : ""
}

module "ecs" {
  source                = "../../modules/ecs"
  name                  = local.name
  app_subnet_ids        = module.networking.app_subnet_ids
  api_sg_id             = module.security_groups.api_sg_id
  game_sg_id            = module.security_groups.game_sg_id
  api_target_group_arn  = module.alb.api_target_group_arn
  game_target_group_arn = module.alb.game_target_group_arn
  execution_role_arn    = module.iam.execution_role_arn
  api_task_role_arn     = module.iam.api_task_role_arn
  game_task_role_arn    = module.iam.game_task_role_arn
  image_repositories    = module.ecr.repository_urls
  secret_arns           = module.secrets.arns
  log_group_names       = module.cloudwatch.log_group_names
  cpu_architecture      = var.cpu_architecture

  # A service can only attach to a target group that a listener already uses.
  depends_on = [module.alb]
}

# Optional custom domain (see variable "domain_name"). The certificate is requested first; it is
# attached to CloudFront only after DNS validation has issued it (attach_domain = true).
resource "aws_acm_certificate" "site" {
  count             = var.domain_name == "" ? 0 : 1
  provider          = aws.us_east_1
  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# Waits until ACM reports the certificate ISSUED (instant when it already is), so CloudFront is
# never given a certificate it would reject.
resource "aws_acm_certificate_validation" "site" {
  count           = var.attach_domain ? 1 : 0
  provider        = aws.us_east_1
  certificate_arn = aws_acm_certificate.site[0].arn

  timeouts {
    create = "15m"
  }
}

locals {
  site_host = var.attach_domain ? var.domain_name : module.frontend.domain_name
}

module "frontend" {
  source          = "../../modules/frontend"
  name            = local.name
  alb_dns_name    = module.alb.dns_name
  origin_secret   = random_password.origin_secret.result
  force_destroy   = true
  aliases         = var.attach_domain ? [var.domain_name] : []
  certificate_arn = var.attach_domain ? aws_acm_certificate_validation.site[0].certificate_arn : ""
}

module "deployer" {
  source      = "../../modules/deployer"
  project     = var.project
  environment = var.environment

  # Everything the pipeline needs to know, published to SSM Parameter Store.
  settings = merge({
    region             = var.region
    cluster            = module.ecs.cluster_name
    api_service        = module.ecs.service_names["api"]
    game_service       = module.ecs.service_names["game"]
    api_family         = module.ecs.task_families["api"]
    game_family        = module.ecs.task_families["game"]
    migrate_family     = module.ecs.task_families["migrate"]
    api_desired_count  = tostring(var.api_desired_count)
    game_desired_count = tostring(var.game_desired_count)
    app_subnets        = join(",", module.networking.app_subnet_ids)
    migrate_sg         = module.security_groups.api_sg_id
    api_repo           = module.ecr.repository_urls["api"]
    game_repo          = module.ecr.repository_urls["game"]
    web_repo           = module.ecr.repository_urls["web"]
    site_bucket        = module.frontend.bucket_name
    distribution_id    = module.frontend.distribution_id
    public_url         = "https://${local.site_host}"
    migrate_log_group  = module.cloudwatch.log_group_names["migrate"]
    cpu_architecture   = var.cpu_architecture
    data_store         = var.data_store
    }, local.managed ? {
    rds_identifier = module.rds[0].identifier
    } : {
    data_host_instance_id = module.selfhosted_data[0].instance_id
    backup_bucket         = module.selfhosted_data[0].backup_bucket
  })

  ecr_repository_arns   = values(module.ecr.repository_arns)
  cluster_name          = module.ecs.cluster_name
  service_names         = values(module.ecs.service_names)
  migrate_family        = module.ecs.task_families["migrate"]
  pass_role_arns        = [module.iam.execution_role_arn, module.iam.api_task_role_arn, module.iam.game_task_role_arn]
  site_bucket_arn       = module.frontend.bucket_arn
  distribution_arn      = module.frontend.distribution_arn
  migrate_log_group_arn = module.cloudwatch.log_group_arns["migrate"]

  # Backup before migrate: an RDS snapshot (managed) or a pg_dump through SSM (ec2).
  rds_identifier         = local.managed ? module.rds[0].identifier : ""
  data_host_instance_arn = local.managed ? "" : module.selfhosted_data[0].instance_arn
  backup_bucket_arn      = local.managed ? "" : module.selfhosted_data[0].backup_bucket_arn
}
