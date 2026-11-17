variable "name" {
  type = string
}

variable "secret_arns" {
  description = "Secrets the execution role may read"
  type        = list(string)
}
