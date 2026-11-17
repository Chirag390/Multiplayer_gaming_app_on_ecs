variable "name" {
  type = string
}

variable "alb_dns_name" {
  type = string
}

variable "origin_secret" {
  type      = string
  sensitive = true
}

variable "force_destroy" {
  description = "dev: allow terraform destroy to empty the bucket"
  type        = bool
  default     = false
}
