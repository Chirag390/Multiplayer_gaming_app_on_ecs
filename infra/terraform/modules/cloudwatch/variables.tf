variable "name" {
  type = string
}

variable "log_retention_days" {
  type    = number
  default = 14
}

variable "alert_email" {
  description = "Where alarms and budget warnings go. Empty: alarms still exist, nobody is emailed."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  type    = number
  default = 40
}

variable "alb_arn_suffix" {
  type = string
}

variable "api_target_group_arn_suffix" {
  type = string
}

variable "game_target_group_arn_suffix" {
  type = string
}

variable "rds_identifier" {
  description = "Empty when the data store is self-hosted (no RDS alarm)"
  type        = string
  default     = ""
}

variable "redis_replication_group_id" {
  description = "Empty when the data store is self-hosted (no ElastiCache alarm)"
  type        = string
  default     = ""
}
