# bootstrap

Creates the S3 bucket that holds Terraform state for every environment: versioned, encrypted, never public. Applied once per AWS account with local state, then left alone.

```powershell
terraform init
terraform apply
```

Output `state_bucket` goes into `envs/dev/backend.hcl`. Locking uses S3's native lockfile (ADR 0007), so there is no DynamoDB table.
