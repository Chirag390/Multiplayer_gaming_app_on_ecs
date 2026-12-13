variable "project" {
  type    = string
  default = "neon-arena"
}

variable "environment" {
  type    = string
  default = "dev"
}

variable "region" {
  type    = string
  default = "ap-south-1"
}

variable "alert_email" {
  description = "Email for alarms and the budget. Leave empty to skip email."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  type    = number
  default = 40
}

variable "cpu_architecture" {
  description = "X86_64 (most Jenkins servers) or ARM64 (Graviton / Apple silicon builders)"
  type        = string
  default     = "X86_64"
}

variable "api_desired_count" {
  description = "Tasks the first deployment starts. Change later with update-service."
  type        = number
  default     = 1
}

variable "game_desired_count" {
  type    = number
  default = 1
}

variable "data_store" {
  description = <<-EOT
    Where PostgreSQL and Redis run:
      ec2      one private EC2 instance running both in Docker (the default; works in every account)
      managed  RDS + ElastiCache (needs permission to create them)
  EOT
  type        = string
  default     = "ec2"
  validation {
    condition     = contains(["managed", "ec2"], var.data_store)
    error_message = "data_store must be \"managed\" or \"ec2\"."
  }
}

variable "data_host_instance_type" {
  description = "data_store = ec2 only"
  type        = string
  default     = "t3.small"
}

variable "domain_name" {
  description = <<-EOT
    Optional custom domain for the game, e.g. "game.example.com". Two steps:
      1. Set domain_name, apply: an ACM certificate is requested. Add the validation record
         from `terraform output certificate_validation` at your DNS provider.
      2. When the certificate is ISSUED (aws acm describe-certificate), set attach_domain = true and
         apply: CloudFront serves the domain. Then point the domain at `cloudfront_domain`.
  EOT
  type        = string
  default     = ""
}

variable "attach_domain" {
  description = "Step 2 of domain_name: attach the issued certificate and the domain to CloudFront"
  type        = bool
  default     = false
  validation {
    condition     = !var.attach_domain || var.domain_name != ""
    error_message = "attach_domain = true needs domain_name to be set."
  }
}
