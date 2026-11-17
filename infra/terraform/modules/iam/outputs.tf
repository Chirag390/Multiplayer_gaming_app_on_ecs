output "execution_role_arn" {
  value = aws_iam_role.execution.arn
}

output "api_task_role_arn" {
  value = aws_iam_role.task["api"].arn
}

output "game_task_role_arn" {
  value = aws_iam_role.task["game"].arn
}
