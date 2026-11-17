output "jenkins_user_name" {
  value = aws_iam_user.jenkins.name
}

output "deploy_policy_arn" {
  value = aws_iam_policy.deploy.arn
}

output "settings_path" {
  value = local.prefix
}
