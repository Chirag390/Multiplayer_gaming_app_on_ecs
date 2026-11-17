variable "name" {
  type = string
}

variable "app_subnet_ids" {
  type = list(string)
}

variable "api_sg_id" {
  type = string
}

variable "game_sg_id" {
  type = string
}

variable "api_target_group_arn" {
  type = string
}

variable "game_target_group_arn" {
  type = string
}

variable "execution_role_arn" {
  type = string
}

variable "api_task_role_arn" {
  type = string
}

variable "game_task_role_arn" {
  type = string
}

variable "image_repositories" {
  description = "Map with api and game => ECR repository URL"
  type        = map(string)
}

variable "initial_image_tag" {
  description = "An image tag already in ECR (built and tested in dev): prod starts on a real version"
  type        = string
}

variable "secret_arns" {
  type = map(string)
}

variable "log_group_names" {
  type = map(string)
}

variable "log_level" {
  type    = string
  default = "info"
}

variable "cpu_architecture" {
  description = "X86_64, or ARM64 if the Jenkins agent builds ARM images"
  type        = string
  default     = "X86_64"
}

variable "api_cpu" {
  type    = number
  default = 256
}

variable "api_memory" {
  type    = number
  default = 512
}

variable "game_cpu" {
  type    = number
  default = 512
}

variable "game_memory" {
  type    = number
  default = 1024
}

variable "match_duration_seconds" {
  type    = number
  default = 180
}

variable "vpc_id" {
  type = string
}

variable "listener_arn" {
  description = "The ALB listener whose rules CodeDeploy switches between blue and green"
  type        = string
}

variable "api_desired_count" {
  type    = number
  default = 2
}

variable "game_desired_count" {
  type    = number
  default = 2
}

variable "game_blue_wait_minutes" {
  description = "How long old game tasks keep running after the switch, so live matches finish"
  type        = number
  default     = 5
}

variable "rollback_alarm_names" {
  description = "CloudWatch alarms that trigger an automatic rollback while a deployment runs"
  type        = list(string)
  default     = []
}
