# Application Load Balancer (docs/06, section 3). Only two paths are forwarded, and only for
# requests that carry the secret header CloudFront adds. Anything else gets 403.

resource "aws_lb" "this" {
  name                       = var.name
  load_balancer_type         = "application"
  internal                   = false
  subnets                    = var.public_subnet_ids
  security_groups            = [var.alb_sg_id]
  idle_timeout               = 120  # above the 25 s Socket.IO ping, so live sockets are never cut
  drop_invalid_header_fields = true # reject malformed headers (request smuggling protection)
}

resource "aws_lb_target_group" "api" {
  name                 = "${var.name}-api"
  port                 = 3000
  protocol             = "HTTP"
  target_type          = "ip" # Fargate tasks are registered by IP (awsvpc networking)
  vpc_id               = var.vpc_id
  deregistration_delay = 30

  health_check {
    path                = "/health"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_target_group" "game" {
  name                 = "${var.name}-game"
  port                 = 3001
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.vpc_id
  deregistration_delay = 120 # lets live games drain during a deployment

  health_check {
    path                = "/health"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

resource "aws_lb_listener_rule" "api" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 10

  condition {
    path_pattern {
      values = ["/api/*"]
    }
  }
  condition {
    http_header {
      http_header_name = "X-Origin-Verify"
      values           = [var.origin_secret]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }

  # With blue-green (prod), CodeDeploy points this rule at the green target group on each deployment.
  # Terraform must not point it back, or the next apply would send players to stopped tasks.
  lifecycle {
    ignore_changes = [action]
  }
}

resource "aws_lb_listener_rule" "game" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 20

  condition {
    path_pattern {
      values = ["/socket.io/*"]
    }
  }
  condition {
    http_header {
      http_header_name = "X-Origin-Verify"
      values           = [var.origin_secret]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.game.arn
  }

  # With blue-green (prod), CodeDeploy points this rule at the green target group on each deployment.
  # Terraform must not point it back, or the next apply would send players to stopped tasks.
  lifecycle {
    ignore_changes = [action]
  }
}
