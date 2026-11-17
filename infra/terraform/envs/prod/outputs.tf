output "public_url" {
  value = "https://${module.frontend.domain_name}"
}

output "jenkins_iam_user" {
  value = module.deployer.jenkins_user_name
}

output "deploy_settings_path" {
  value = module.deployer.settings_path
}

output "codedeploy_app" {
  value = module.ecs.codedeploy_app
}

output "ecs_cluster" {
  value = module.ecs.cluster_name
}
