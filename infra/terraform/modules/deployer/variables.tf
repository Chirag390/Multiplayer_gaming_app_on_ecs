variable "project" {
  type = string
}

variable "environment" {
  type = string
}

variable "settings" {
  description = "Deploy settings published to SSM, name => value"
  type        = map(string)
}

variable "ecr_repository_arns" {
  type = list(string)
}

variable "cluster_name" {
  type = string
}

variable "service_names" {
  type = list(string)
}

variable "migrate_family" {
  type = string
}

variable "pass_role_arns" {
  type = list(string)
}

variable "site_bucket_arn" {
  type = string
}

variable "distribution_arn" {
  type = string
}

variable "migrate_log_group_arn" {
  type = string
}

variable "force_destroy_user" {
  description = "Delete the Jenkins user's access keys on destroy (dev: true)"
  type        = bool
  default     = true
}

variable "rds_identifier" {
  description = "Managed data store: lets the pipeline snapshot this RDS instance before migrating"
  type        = string
  default     = ""
}

variable "data_host_instance_arn" {
  description = "Self-hosted data store: lets the pipeline run pg_dump on this instance through SSM"
  type        = string
  default     = ""
}

variable "backup_bucket_arn" {
  description = "Self-hosted data store: the bucket holding pg_dump backups"
  type        = string
  default     = ""
}
