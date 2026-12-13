output "public_url" {
  description = "The game, once the pipeline has deployed it"
  value       = "https://${local.site_host}"
}

output "cloudfront_domain" {
  description = "Point your domain here: CNAME (subdomain) or alias (root domain)"
  value       = module.frontend.domain_name
}

output "certificate_validation" {
  description = "Add this record at your DNS provider so ACM can issue the certificate"
  value = var.domain_name == "" ? null : [
    for o in aws_acm_certificate.site[0].domain_validation_options : {
      type  = o.resource_record_type
      name  = o.resource_record_name
      value = o.resource_record_value
    }
  ]
}

output "certificate_arn" {
  description = "Check it with: aws acm describe-certificate --region us-east-1 --certificate-arn <this> --query Certificate.Status"
  value       = var.domain_name == "" ? null : aws_acm_certificate.site[0].arn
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
