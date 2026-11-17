terraform {
  required_version = ">= 1.10.0" # S3 native state locking (use_lockfile) needs 1.10+

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0" # CodeDeploy ECS blue/green is supported throughout 6.x
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Partial configuration: the values are in backend.hcl (copy backend.hcl.example), because
  # the bucket name contains your account id.
  #   terraform init -backend-config=backend.hcl
  backend "s3" {}
}
