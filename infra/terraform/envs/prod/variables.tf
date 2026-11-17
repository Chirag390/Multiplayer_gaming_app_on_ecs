variable "project" {
  type    = string
  default = "neon-arena"
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "region" {
  type    = string
  default = "ap-south-1"
}

variable "initial_image_tag" {
  description = "An image tag already built and tested by the dev pipeline. Prod starts on it."
  type        = string
}

variable "alert_email" {
  type    = string
  default = ""
}

variable "monthly_budget_usd" {
  type    = number
  default = 150
}

variable "cpu_architecture" {
  type    = string
  default = "X86_64"
}
