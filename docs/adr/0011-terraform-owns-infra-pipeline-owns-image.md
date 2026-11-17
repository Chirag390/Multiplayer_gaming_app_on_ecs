# ADR 0011 - Terraform owns the infrastructure, the pipeline owns what runs on it

Status: Accepted (Phase 7)

## Context

Both Terraform and Jenkins could change an ECS service: Terraform through the task definition it declares, Jenkins by deploying a new image. If both did, every `terraform apply` would put the image Terraform knows about back in place, silently rolling back the last deployment. The pipeline also needs to know dozens of IDs (cluster, subnets, repositories, bucket), which change every time an environment is rebuilt.

## Decision

- Terraform creates the services and the first revision of each task definition with a placeholder image, and ignores `task_definition` and `desired_count` on the services afterwards.
- The pipeline deploys by copying the newest task definition revision of each family, replacing only the image, registering it, and updating the service. Configuration changed in Terraform (environment, sizes, secrets) therefore goes out with the next deployment.
- Terraform publishes every value the pipeline needs to SSM Parameter Store under `/<project>/<env>/deploy/`. The Jenkins job holds only an AWS credential and the environment name.

## Consequences

- `terraform apply` never undoes a deployment, and a deployment never fights Terraform.
- A Terraform change to a task definition takes effect on the next pipeline run, not at apply time. This is stated in the ECS module and the runbook.
- Rebuilding an environment from nothing needs no Jenkins reconfiguration.
- The first pipeline run after a fresh apply scales the services from 0 to their desired count.
