variable "name" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "subnet_id" {
  description = "A private app subnet (needs NAT for the first-boot installs)"
  type        = string
}

variable "extra_security_group_ids" {
  description = "The rds and redis security groups: they hold the inbound rules from the tasks"
  type        = list(string)
}

variable "instance_type" {
  type    = string
  default = "t3.small"
}

variable "architecture" {
  description = "x86_64 or arm64 (use arm64 with t4g instance types)"
  type        = string
  default     = "x86_64"
}

variable "volume_size_gb" {
  type    = number
  default = 20
}

variable "db_name" {
  type    = string
  default = "neon_arena"
}

variable "db_username" {
  type    = string
  default = "neon_app"
}

variable "backup_retention_days" {
  type    = number
  default = 30
}

variable "snapshot_retention_count" {
  type    = number
  default = 7
}

variable "force_destroy" {
  type    = bool
  default = true
}

variable "alerts_topic_arn" {
  description = "SNS topic told when a recovery happens. Empty: recovery without email."
  type        = string
  default     = ""
}
