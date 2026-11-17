# envs/dev

The dev environment: wires the modules together and chooses sizes (one NAT, single-AZ RDS, one Redis node, one task per service).

```powershell
Copy-Item backend.hcl.example backend.hcl          # the state bucket from bootstrap
Copy-Item terraform.tfvars.example terraform.tfvars
terraform init -backend-config="backend.hcl"
terraform plan -out tfplan
terraform apply tfplan
```

`backend.hcl` and `terraform.tfvars` are git-ignored. Full walkthrough: `docs/runbooks/phase-07-09-aws-jenkins.md`.
