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
  description = "Placeholder for the first task definition revision; the pipeline replaces it"
  type        = string
  default     = "not-deployed-yet"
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
