# ECS Fargate with BLUE-GREEN deployments through CodeDeploy (Phase 10, ADR 0012).
#
# Same cluster and task definitions as modules/ecs; the difference is how a new version goes live:
#   rolling (modules/ecs, dev)        tasks are replaced a few at a time in one target group
#   blue-green (this module, prod)    a complete new set of tasks (green) starts in a second target
#                                     group, passes health checks, then the ALB rule is switched to it
#                                     in one step. The old set (blue) keeps running for a few minutes,
#                                     so live games on it finish, and a rollback is an instant switch back.
#
# Who owns what (as in modules/ecs):
#   Terraform  creates the cluster, the services, and the first revision of each task definition
#              (with a placeholder image tag). It never changes the running image afterwards.
#   Jenkins    registers a new task definition revision with the commit's image and updates
#              the service. That is a deployment.
# With CodeDeploy in control, the services also ignore load_balancer changes: CodeDeploy swaps the
# target group between blue and green on every deployment.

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


# ---- green target groups: the second half of each blue/green pair ----
data "aws_lb_target_group" "blue" {
  for_each = { api = var.api_target_group_arn, game = var.game_target_group_arn }
  arn      = each.value
}

resource "aws_lb_target_group" "green" {
  for_each             = { api = 3000, game = 3001 }
  name                 = "${var.name}-${each.key}-g"
  port                 = each.value
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.vpc_id
  deregistration_delay = each.key == "game" ? 120 : 30

  health_check {
    path                = "/health"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

# A second listener that always points at the NEW (green) tasks. It attaches the green target groups
# to the load balancer (ECS cannot register tasks in a target group no load balancer uses), and
# gives CodeDeploy a test route. Port 9000 is not open in the ALB security group: internal only.
data "aws_lb_listener" "prod" {
  arn = var.listener_arn
}

resource "aws_lb_listener" "test" {
  load_balancer_arn = data.aws_lb_listener.prod.load_balancer_arn
  port              = 9000
  protocol          = "HTTP"

  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}

resource "aws_lb_listener_rule" "test" {
  for_each     = { api = { priority = 10, path = "/api/*" }, game = { priority = 20, path = "/socket.io/*" } }
  listener_arn = aws_lb_listener.test.arn
  priority     = each.value.priority

  condition {
    path_pattern {
      values = [each.value.path]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.green[each.key].arn
  }

  # CodeDeploy flips these between blue and green on every deployment.
  lifecycle {
    ignore_changes = [action]
  }
}

locals {
  services = {
    api = {
      task_definition = aws_ecs_task_definition.api.arn
      sg              = var.api_sg_id
      blue_tg         = var.api_target_group_arn
      port            = 3000
      desired         = var.api_desired_count
      # API requests are short: keep the old tasks only briefly.
      blue_wait_minutes = 1
    }
    game = {
      task_definition = aws_ecs_task_definition.game.arn
      sg              = var.game_sg_id
      blue_tg         = var.game_target_group_arn
      port            = 3001
      desired         = var.game_desired_count
      # Matches last up to 3 minutes: the old game tasks keep their players until they finish.
      blue_wait_minutes = var.game_blue_wait_minutes
    }
  }
}

resource "aws_ecs_service" "this" {
  for_each                          = local.services
  name                              = each.key
  cluster                           = aws_ecs_cluster.this.id
  task_definition                   = each.value.task_definition
  launch_type                       = "FARGATE"
  desired_count                     = each.value.desired # starting count; autoscaling changes it afterwards
  enable_execute_command            = true
  health_check_grace_period_seconds = 30
  propagate_tags                    = "SERVICE"

  deployment_controller {
    type = "CODE_DEPLOY"
  }

  network_configuration {
    subnets          = var.app_subnet_ids
    security_groups  = [each.value.sg]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = each.value.blue_tg
    container_name   = each.key
    container_port   = each.value.port
  }

  lifecycle {
    ignore_changes = [task_definition, desired_count, load_balancer]
  }

  depends_on = [aws_lb_listener_rule.test]
}

# ---- CodeDeploy: performs the blue/green switch ----
resource "aws_codedeploy_app" "this" {
  name             = var.name
  compute_platform = "ECS"
}

data "aws_iam_policy_document" "codedeploy_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["codedeploy.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "codedeploy" {
  name               = "${var.name}-codedeploy"
  assume_role_policy = data.aws_iam_policy_document.codedeploy_assume.json
}

# AWS managed: lets CodeDeploy create task sets, change listener rules and pass the task roles.
resource "aws_iam_role_policy_attachment" "codedeploy" {
  role       = aws_iam_role.codedeploy.name
  policy_arn = "arn:aws:iam::aws:policy/AWSCodeDeployRoleForECS"
}

resource "aws_codedeploy_deployment_group" "this" {
  for_each               = local.services
  app_name               = aws_codedeploy_app.this.name
  deployment_group_name  = each.key
  service_role_arn       = aws_iam_role.codedeploy.arn
  deployment_config_name = "CodeDeployDefault.ECSAllAtOnce" # switch all traffic at once, after green is healthy

  deployment_style {
    deployment_type   = "BLUE_GREEN"
    deployment_option = "WITH_TRAFFIC_CONTROL"
  }

  blue_green_deployment_config {
    deployment_ready_option {
      action_on_timeout = "CONTINUE_DEPLOYMENT" # no manual pause: the Jenkins approval happened before
    }
    terminate_blue_instances_on_deployment_success {
      action                           = "TERMINATE"
      termination_wait_time_in_minutes = each.value.blue_wait_minutes
    }
  }

  # A failed deployment, or one of these alarms firing during it, switches traffic back to blue.
  auto_rollback_configuration {
    enabled = true
    events  = length(var.rollback_alarm_names) > 0 ? ["DEPLOYMENT_FAILURE", "DEPLOYMENT_STOP_ON_ALARM"] : ["DEPLOYMENT_FAILURE"]
  }

  dynamic "alarm_configuration" {
    for_each = length(var.rollback_alarm_names) > 0 ? [1] : []
    content {
      enabled = true
      alarms  = var.rollback_alarm_names
    }
  }

  ecs_service {
    cluster_name = aws_ecs_cluster.this.name
    service_name = aws_ecs_service.this[each.key].name
  }

  load_balancer_info {
    target_group_pair_info {
      prod_traffic_route {
        listener_arns = [var.listener_arn]
      }
      test_traffic_route {
        listener_arns = [aws_lb_listener.test.arn]
      }
      target_group {
        name = data.aws_lb_target_group.blue[each.key].name
      }
      target_group {
        name = aws_lb_target_group.green[each.key].name
      }
    }
  }
}
