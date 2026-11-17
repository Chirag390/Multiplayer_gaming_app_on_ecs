# Bootstrap: the S3 bucket that stores Terraform state for every environment.
# Applied ONCE, with local state (there is nowhere else to keep it yet):
#   cd infra/terraform/bootstrap
#   terraform init
#   terraform apply
# Then never destroyed while any environment exists: it holds their state.

terraform {
  required_version = ">= 1.10.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

variable "region" {
  description = "AWS region for the state bucket. Same as the environments."
  type        = string
  default     = "ap-south-1"
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "neon-arena", ManagedBy = "terraform", Stack = "bootstrap" }
  }
}

data "aws_caller_identity" "current" {}

# Bucket names are global across all AWS accounts, so the account id makes it unique.
resource "aws_s3_bucket" "state" {
  bucket = "neon-arena-tfstate-${data.aws_caller_identity.current.account_id}"
}

# Every state write keeps the previous version: a broken apply can be rolled back by hand.
resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

# State files contain secrets (generated passwords). Encrypted at rest, never public.
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

output "state_bucket" {
  description = "Put this in infra/terraform/envs/dev/backend.hcl"
  value       = aws_s3_bucket.state.bucket
}
