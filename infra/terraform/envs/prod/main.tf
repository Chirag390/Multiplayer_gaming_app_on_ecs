# Neon Arena, production environment (Phase 10). Same modules as dev, with production sizes,
# plus blue-green deployments (modules/ecs-bluegreen) and autoscaling.
#
# Images are NOT built for prod. Prod uses the ECR repositories the dev environment created and
# deploys tags the dev pipeline already built, scanned and ran: build once, promote the same
# artefact (ADR 0012). Apply dev first.

locals {
  name = "${var.project}-${var.environment}" # neon-arena-prod
}

data "aws_availability_zones" "available" {
  state = "available"
}

# The shared repositories, created by envs/dev.
data "aws_ecr_repository" "this" {
  for_each = toset(["api", "game", "web"])
  name     = "${var.project}/${each.key}"
}

locals {
  repository_urls = { for k, r in data.aws_ecr_repository.this : k => r.repository_url }
}

module "networking" {
  source             = "../../modules/networking"
  name               = local.name
  cidr               = "10.30.0.0/16"
  azs                = slice(data.aws_availability_zones.available.names, 0, 2)
  public_cidrs       = ["10.30.0.0/24", "10.30.1.0/24"]
  app_cidrs          = ["10.30.10.0/24", "10.30.11.0/24"]
  db_cidrs           = ["10.30.20.0/24", "10.30.21.0/24"]
  single_nat_gateway = false # one NAT per AZ: losing an AZ must not cut the other's outbound traffic
}

module "security_groups" {
  source = "../../modules/security-groups"
  name   = local.name
  vpc_id = module.networking.vpc_id
}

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

module "rds" {
  source                = "../../modules/rds"
  name                  = local.name
  db_subnet_ids         = module.networking.db_subnet_ids
  rds_sg_id             = module.security_groups.rds_sg_id
  instance_class        = "db.t4g.small"
  allocated_storage     = 50
  multi_az              = true # a standby in the second AZ takes over automatically
  backup_retention_days = 7
  deletion_protection   = true  # terraform destroy refuses until you turn this off on purpose
  skip_final_snapshot   = false # a destroy leaves a final snapshot
}

module "redis" {
  source        = "../../modules/redis"
  name          = local.name
  db_subnet_ids = module.networking.db_subnet_ids
  redis_sg_id   = module.security_groups.redis_sg_id
  node_type     = "cache.t4g.small"
  node_count    = 2 # primary + replica with automatic failover
}

module "secrets" {
  source               = "../../modules/secrets"
  name                 = "${var.project}/${var.environment}"
  db_address           = module.rds.address
  db_port              = module.rds.port
  db_name              = module.rds.db_name
  db_username          = module.rds.username
  db_password          = module.rds.password
  redis_endpoint       = module.redis.primary_endpoint
  redis_auth_token     = module.redis.auth_token
  recovery_window_days = 7 # a deleted prod secret can be restored for a week
}

module "iam" {
  source      = "../../modules/iam"
  name        = local.name
  secret_arns = values(module.secrets.arns)
}

module "cloudwatch" {
  source                       = "../../modules/cloudwatch"
  name                         = local.name
  log_retention_days           = 90
  alert_email                  = var.alert_email
  monthly_budget_usd           = var.monthly_budget_usd
  alb_arn_suffix               = module.alb.arn_suffix
  api_target_group_arn_suffix  = module.alb.api_target_group_arn_suffix
  game_target_group_arn_suffix = module.alb.game_target_group_arn_suffix
  rds_identifier               = module.rds.identifier
  redis_replication_group_id   = module.redis.replication_group_id
}

module "ecs" {
  source                = "../../modules/ecs-bluegreen"
  name                  = local.name
  vpc_id                = module.networking.vpc_id
  listener_arn          = module.alb.listener_arn
  app_subnet_ids        = module.networking.app_subnet_ids
  api_sg_id             = module.security_groups.api_sg_id
  game_sg_id            = module.security_groups.game_sg_id
  api_target_group_arn  = module.alb.api_target_group_arn
  game_target_group_arn = module.alb.game_target_group_arn
  execution_role_arn    = module.iam.execution_role_arn
  api_task_role_arn     = module.iam.api_task_role_arn
  game_task_role_arn    = module.iam.game_task_role_arn
  image_repositories    = local.repository_urls
  initial_image_tag     = var.initial_image_tag
  secret_arns           = module.secrets.arns
  log_group_names       = module.cloudwatch.log_group_names
  cpu_architecture      = var.cpu_architecture
  api_desired_count     = 2
  game_desired_count    = 2

  # A burst of server errors during a deployment switches traffic back to blue automatically.
  rollback_alarm_names = ["${local.name}-5xx"]

  depends_on = [module.alb, module.cloudwatch]
}

module "autoscaling" {
  source       = "../../modules/autoscaling"
  cluster_name = module.ecs.cluster_name
  services = {
    api  = { min = 2, max = 6, cpu_target = 60, scale_in = true }
    game = { min = 2, max = 6, cpu_target = 60, scale_in = false }
  }
  depends_on = [module.ecs] # the services must exist before they can be scaled
}

module "frontend" {
  source        = "../../modules/frontend"
  name          = local.name
  alb_dns_name  = module.alb.dns_name
  origin_secret = random_password.origin_secret.result
  force_destroy = false
}

module "deployer" {
  source      = "../../modules/deployer"
  project     = var.project
  environment = var.environment

  settings = {
    region                = var.region
    cluster               = module.ecs.cluster_name
    api_service           = module.ecs.service_names["api"]
    game_service          = module.ecs.service_names["game"]
    api_family            = module.ecs.task_families["api"]
    game_family           = module.ecs.task_families["game"]
    migrate_family        = module.ecs.task_families["migrate"]
    api_desired_count     = "2"
    game_desired_count    = "2"
    app_subnets           = join(",", module.networking.app_subnet_ids)
    migrate_sg            = module.security_groups.api_sg_id
    api_repo              = local.repository_urls["api"]
    game_repo             = local.repository_urls["game"]
    web_repo              = local.repository_urls["web"]
    site_bucket           = module.frontend.bucket_name
    distribution_id       = module.frontend.distribution_id
    public_url            = "https://${module.frontend.domain_name}"
    migrate_log_group     = module.cloudwatch.log_group_names["migrate"]
    cpu_architecture      = var.cpu_architecture
    codedeploy_app        = module.ecs.codedeploy_app
    api_deployment_group  = module.ecs.deployment_groups["api"]
    game_deployment_group = module.ecs.deployment_groups["game"]
    data_store            = "managed"
    rds_identifier        = module.rds.identifier
  }

  ecr_repository_arns   = [for r in data.aws_ecr_repository.this : r.arn]
  cluster_name          = module.ecs.cluster_name
  service_names         = values(module.ecs.service_names)
  migrate_family        = module.ecs.task_families["migrate"]
  pass_role_arns        = [module.iam.execution_role_arn, module.iam.api_task_role_arn, module.iam.game_task_role_arn]
  site_bucket_arn       = module.frontend.bucket_arn
  distribution_arn      = module.frontend.distribution_arn
  migrate_log_group_arn = module.cloudwatch.log_group_arns["migrate"]
  force_destroy_user    = false
  rds_identifier        = module.rds.identifier # snapshot before every migration
}

# Prod deploys through CodeDeploy, so the prod Jenkins user also needs these.
data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "codedeploy" {
  statement {
    sid = "BlueGreenDeployments"
    actions = [
      "codedeploy:CreateDeployment", "codedeploy:GetDeployment", "codedeploy:GetDeploymentGroup",
      "codedeploy:GetDeploymentConfig", "codedeploy:GetApplication", "codedeploy:GetApplicationRevision",
      "codedeploy:RegisterApplicationRevision", "codedeploy:StopDeployment",
    ]
    resources = [
      module.ecs.codedeploy_app_arn,
      "arn:aws:codedeploy:${var.region}:${data.aws_caller_identity.current.account_id}:deploymentgroup:${module.ecs.codedeploy_app}/*",
      "arn:aws:codedeploy:${var.region}:${data.aws_caller_identity.current.account_id}:deploymentconfig:*",
    ]
  }
}

resource "aws_iam_user_policy" "codedeploy" {
  name   = "codedeploy-blue-green"
  user   = module.deployer.jenkins_user_name
  policy = data.aws_iam_policy_document.codedeploy.json
}
