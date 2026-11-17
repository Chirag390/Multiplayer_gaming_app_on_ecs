variable "project" {
  type = string
}

variable "repositories" {
  description = "Short names: api, game, web"
  type        = list(string)
}

variable "force_delete" {
  type    = bool
  default = false
}
