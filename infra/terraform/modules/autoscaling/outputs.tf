output "policy_names" {
  value = { for k, p in aws_appautoscaling_policy.cpu : k => p.name }
}
