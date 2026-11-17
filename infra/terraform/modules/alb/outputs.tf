output "dns_name" {
  value = aws_lb.this.dns_name
}

output "arn_suffix" {
  value = aws_lb.this.arn_suffix
}

output "api_target_group_arn" {
  value = aws_lb_target_group.api.arn
}

output "game_target_group_arn" {
  value = aws_lb_target_group.game.arn
}

output "api_target_group_arn_suffix" {
  value = aws_lb_target_group.api.arn_suffix
}

output "game_target_group_arn_suffix" {
  value = aws_lb_target_group.game.arn_suffix
}

output "listener_arn" {
  value = aws_lb_listener.http.arn
}
