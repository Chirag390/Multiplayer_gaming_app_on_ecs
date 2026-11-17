variable "name" {
  description = "Prefix for resource names, e.g. neon-arena-dev"
  type        = string
}

variable "cidr" {
  description = "VPC CIDR block"
  type        = string
}

variable "azs" {
  description = "Two Availability Zones"
  type        = list(string)
}

variable "public_cidrs" {
  type = list(string)
}

variable "app_cidrs" {
  type = list(string)
}

variable "db_cidrs" {
  type = list(string)
}

variable "single_nat_gateway" {
  description = "true: one NAT Gateway for both AZs (dev). false: one per AZ (prod)."
  type        = bool
  default     = true
}
