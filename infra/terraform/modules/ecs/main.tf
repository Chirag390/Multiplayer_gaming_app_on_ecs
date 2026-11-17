# ECS Fargate: one cluster, two long-running services (api, game) and a one-off migration
# task (docs/06, section 4; ADR 0008).
#
# Who owns what:
#   Terraform  creates the cluster, the services, and the first revision of each task definition
#              (with a placeholder image tag). It never changes the running image afterwards.
#   Jenkins    registers a new task definition revision with the commit's image and updates
#              the service. That is a deployment.
# The services ignore task_definition and desired_count changes in Terraform (lifecycle below),
# so a later terraform apply never rolls back what the pipeline deployed.

data "aws_region" "current" {}

locals {
  region = data.aws_region.current.region

  common_env = [
    { name = "NODE_ENV", value = "production" },
    { name = "LOG_LEVEL", value = var.log_level },
    { name = "DATA_STORE", value = "postgres" },
  ]

  app_secrets = [
    { name = "JWT_ACCESS_SECRET", valueFrom = var.secret_arns["jwt_access_secret"] },
    { name = "DATABASE_URL", valueFrom = var.secret_arns["database_url"] },
    { name = "REDIS_URL", valueFrom = var.secret_arns["redis_url"] },
  ]

  log = {
    for k in ["api", "game", "migrate"] : k => {
      logDriver = "awslogs"
      options = {
        awslogs-group         = var.log_group_names[k]
        awslogs-region        = local.region
        awslogs-stream-prefix = k
      }
    }
  }
}

resource "aws_ecs_cluster" "this" {
  name = var.name
  setting {
    name  = "containerInsights"
    value = "enabled" # per-task CPU, memory and network metrics in CloudWatch
  }
}

resource "aws_ecs_task_definition" "api" {
  family                   = "${var.name}-api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.api_cpu
  memory                   = var.api_memory
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.api_task_role_arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.cpu_architecture
  }

  container_definitions = jsonencode([{
    name         = "api"
    image        = "${var.image_repositories["api"]}:${var.initial_image_tag}"
    essential    = true
    portMappings = [{ containerPort = 3000, protocol = "tcp" }]
    environment = concat(local.common_env, [
      { name = "API_PORT", value = "3000" },
      # Two proxies in front: CloudFront, then the ALB. Decides which X-Forwarded-For entry is the player.
      { name = "TRUST_PROXY", value = "2" },
    ])
    secrets          = local.app_secrets
    logConfiguration = local.log["api"]
    stopTimeout      = 30
    linuxParameters  = { initProcessEnabled = true } # needed by ECS Exec
    healthCheck = {
      command     = ["CMD-SHELL", "node -e \"fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""]
      interval    = 15
      timeout     = 5
      retries     = 3
      startPeriod = 15
    }
  }])
}

resource "aws_ecs_task_definition" "game" {
  family                   = "${var.name}-game"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.game_cpu
  memory                   = var.game_memory
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.game_task_role_arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.cpu_architecture
  }

  container_definitions = jsonencode([{
    name         = "game"
    image        = "${var.image_repositories["game"]}:${var.initial_image_tag}"
    essential    = true
    portMappings = [{ containerPort = 3001, protocol = "tcp" }]
    environment = concat(local.common_env, [
      { name = "GAME_PORT", value = "3001" },
      { name = "MATCH_DURATION_SECONDS", value = tostring(var.match_duration_seconds) },
    ])
    secrets          = local.app_secrets
    logConfiguration = local.log["game"]
    # After SIGTERM the game server ends running games and stores results. 120 s is the Fargate maximum.
    stopTimeout     = 120
    linuxParameters = { initProcessEnabled = true }
    healthCheck = {
      command     = ["CMD-SHELL", "node -e \"fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""]
      interval    = 15
      timeout     = 5
      retries     = 3
      startPeriod = 15
    }
  }])
}

# The migration task: the API image running dist/migrate.js once. It only needs DATABASE_URL.
resource "aws_ecs_task_definition" "migrate" {
  family                   = "${var.name}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.api_task_role_arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.cpu_architecture
  }

  container_definitions = jsonencode([{
    name             = "migrate"
    image            = "${var.image_repositories["api"]}:${var.initial_image_tag}"
    essential        = true
    command          = ["node", "dist/migrate.js"]
    environment      = [{ name = "NODE_ENV", value = "production" }]
    secrets          = [{ name = "DATABASE_URL", valueFrom = var.secret_arns["database_url"] }]
    logConfiguration = local.log["migrate"]
  }])
}

resource "aws_ecs_service" "api" {
  name                              = "api"
  cluster                           = aws_ecs_cluster.this.id
  task_definition                   = aws_ecs_task_definition.api.arn
  launch_type                       = "FARGATE"
  desired_count                     = 0 # the first pipeline run scales it up once a real image exists
  enable_execute_command            = true
  health_check_grace_period_seconds = 30
  propagate_tags                    = "SERVICE"

  # Rolling deployment: start new tasks before stopping old ones (100% / 200%), and if the new
  # tasks keep failing their health checks, stop and roll back to the last working revision.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = var.app_subnet_ids
    security_groups  = [var.api_sg_id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = var.api_target_group_arn
    container_name   = "api"
    container_port   = 3000
  }

  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
}

resource "aws_ecs_service" "game" {
  name                              = "game"
  cluster                           = aws_ecs_cluster.this.id
  task_definition                   = aws_ecs_task_definition.game.arn
  launch_type                       = "FARGATE"
  desired_count                     = 0
  enable_execute_command            = true
  health_check_grace_period_seconds = 30
  propagate_tags                    = "SERVICE"

  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = var.app_subnet_ids
    security_groups  = [var.game_sg_id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = var.game_target_group_arn
    container_name   = "game"
    container_port   = 3001
  }

  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
}
