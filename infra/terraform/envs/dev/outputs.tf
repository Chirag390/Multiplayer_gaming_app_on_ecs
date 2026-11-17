output "public_url" {
  description = "The game, once the pipeline has deployed it"
  value       = "https://${module.frontend.domain_name}"
}

output "jenkins_iam_user" {
  description = "Create its access key: aws iam create-access-key --user-name <this>"
  value       = module.deployer.jenkins_user_name
}

output "deploy_settings_path" {
  description = "SSM Parameter Store path the pipeline reads"
  value       = module.deployer.settings_path
}

output "ecr_repositories" {
  value = module.ecr.repository_urls
}

output "ecs_cluster" {
  value = module.ecs.cluster_name
}

output "alb_dns_name" {
  description = "Not usable directly: the ALB only accepts requests from CloudFront"
  value       = module.alb.dns_name
}

output "data_store" {
  value = var.data_store
}

output "data_host_instance_id" {
  description = "data_store = ec2: open a shell with  aws ssm start-session --target <id>"
  value       = var.data_store == "ec2" ? module.selfhosted_data[0].instance_id : null
}
