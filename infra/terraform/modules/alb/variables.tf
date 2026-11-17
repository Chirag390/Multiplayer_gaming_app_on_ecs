variable "name" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "alb_sg_id" {
  type = string
}

variable "origin_secret" {
  description = "Value of the X-Origin-Verify header CloudFront sends. Requests without it are refused."
  type        = string
  sensitive   = true
}
