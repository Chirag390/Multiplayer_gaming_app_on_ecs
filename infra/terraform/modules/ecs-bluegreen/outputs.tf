output "cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "cluster_arn" {
  value = aws_ecs_cluster.this.arn
}

output "service_names" {
  value = { for k, s in aws_ecs_service.this : k => s.name }
}

output "task_families" {
  value = {
    api     = aws_ecs_task_definition.api.family
    game    = aws_ecs_task_definition.game.family
    migrate = aws_ecs_task_definition.migrate.family
  }
}

output "codedeploy_app" {
  value = aws_codedeploy_app.this.name
}

output "codedeploy_app_arn" {
  value = aws_codedeploy_app.this.arn
}

output "deployment_groups" {
  value = { for k, g in aws_codedeploy_deployment_group.this : k => g.deployment_group_name }
}
