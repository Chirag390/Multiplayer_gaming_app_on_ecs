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

variable "aliases" {
  description = "Custom domain names for the distribution, e.g. [\"game.example.com\"]. Empty: only the cloudfront.net name"
  type        = list(string)
  default     = []
}

variable "certificate_arn" {
  description = "ACM certificate in us-east-1 covering every alias. Empty: the default *.cloudfront.net certificate"
  type        = string
  default     = ""
}
