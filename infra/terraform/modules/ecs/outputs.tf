output "cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "cluster_arn" {
  value = aws_ecs_cluster.this.arn
}

output "service_names" {
  value = { api = aws_ecs_service.api.name, game = aws_ecs_service.game.name }
}

output "task_families" {
  value = {
    api     = aws_ecs_task_definition.api.family
    game    = aws_ecs_task_definition.game.family
    migrate = aws_ecs_task_definition.migrate.family
  }
}
