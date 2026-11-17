# envs/prod

The production environment (Phase 10): two NAT Gateways, Multi-AZ RDS with deletion protection and 7-day backups, a two-node Redis with failover, two tasks per service with CPU autoscaling, 90-day logs, and blue-green deployments through CodeDeploy.

Apply dev first: prod reuses the ECR repositories dev created and starts on an image tag the dev pipeline already built.

```powershell
Copy-Item backend.hcl.example backend.hcl
Copy-Item terraform.tfvars.example terraform.tfvars   # set initial_image_tag to a tag running in dev
terraform init -backend-config="backend.hcl"
terraform plan -out tfplan
terraform apply tfplan
```

Deploy with the `ci/Jenkinsfile.prod` job. Full walkthrough: `docs/runbooks/phase-10.md`.
