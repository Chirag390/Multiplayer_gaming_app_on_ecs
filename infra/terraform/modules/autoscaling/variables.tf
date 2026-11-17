variable "cluster_name" {
  type = string
}

variable "services" {
  description = "Service name => { min, max, cpu_target, scale_in }"
  type = map(object({
    min        = number
    max        = number
    cpu_target = number
    scale_in   = bool
  }))
}
