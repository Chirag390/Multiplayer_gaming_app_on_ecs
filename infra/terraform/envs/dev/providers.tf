provider "aws" {
  region = var.region

  # Every resource gets these tags: cost reports can be filtered by project and environment.
  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}
