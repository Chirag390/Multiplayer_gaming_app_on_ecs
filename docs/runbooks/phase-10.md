# Phase 10 Runbook - Production Deployment Strategies

> Apply this after your session. Nothing here changes the dev environment or the dev Jenkins job you demo; the only shared change is that the ALB listener rules now ignore action changes in Terraform, which has no effect in dev.

## 1. Objective

A production environment that is built for availability and deployed without interrupting players:

- Promote, do not rebuild: prod deploys only image tags the dev pipeline already built, tested, scanned and ran.
- Blue-green deployments with CodeDeploy: the new version starts beside the old one, traffic switches at once when it is healthy, live matches finish on the old tasks, and failure switches back automatically.
- Autoscaling on CPU, with scale-in disabled for the game service so the autoscaler never ends live matches.
- A manual approval before anything changes in production.
- Production sizing: NAT per AZ, Multi-AZ RDS with deletion protection and 7-day backups, two-node Redis with failover, two tasks per service, 90-day logs.

## 2. Rolling versus blue-green

```mermaid
flowchart TB
  subgraph rolling["Rolling (dev): one target group"]
    direction LR
    r1["v1 v1"] --> r2["v1 v1 v2"] --> r3["v1 v2"] --> r4["v2 v2"]
  end
  subgraph bluegreen["Blue-green (prod): two target groups"]
    direction LR
    b1["blue: v1 v1<br/>green: empty"] --> b2["blue: v1 v1<br/>green: v2 v2 (testing)"] --> b3["switch the ALB rule<br/>live traffic on green"] --> b4["blue kept 5 min<br/>then stopped"]
  end
```

| | Rolling (dev) | Blue-green (prod) |
|---|---|---|
| How | Tasks replaced gradually in one target group | A full new set starts in a second target group; traffic switches at once |
| Live game matches | End on each replaced task | Finish on the old (blue) tasks, kept for 5 minutes |
| Automatic rollback | Circuit breaker, if new tasks never become healthy | Deployment failure or the 5xx alarm during the deployment switches back to blue |
| Manual rollback | Another rolling deploy of an older tag | A prod run with an older tag; the switch itself is instant |
| Extra capacity | Up to 200% briefly | 200% for the deployment plus the blue wait |

## 3. What was added

| File | Purpose |
|------|---------|
| `infra/terraform/modules/ecs-bluegreen/` | Cluster, task definitions, services under the CodeDeploy controller, green target groups, private test listener (9000), CodeDeploy app, deployment groups and role |
| `infra/terraform/modules/autoscaling/` | CPU target tracking per service, with optional scale-in |
| `infra/terraform/envs/prod/` | The production environment wiring and sizes; reuses dev's ECR repositories |
| `ci/Jenkinsfile.prod` | Prepare, verify the tag exists, approval, migrate, blue-green deploy, publish, smoke test |
| `ci/scripts/verify-images.sh` | Refuses a tag that is not already in ECR |
| `ci/scripts/deploy-bluegreen.sh` | Registers task definitions, creates the two CodeDeploy deployments with an AppSpec, waits, reports rollbacks |
| `modules/alb` (changed) | Listener rules ignore action changes, because CodeDeploy switches them |
| `docs/adr/0012-...` | Why prod promotes artefacts and deploys blue-green |

## 4. Create the production environment

Prerequisite: dev is applied and its pipeline has deployed at least once, so the ECR repositories hold a tested tag.

```powershell
cd "$HOME\Desktop\neon-arena\infra\terraform\envs\prod"
Copy-Item backend.hcl.example backend.hcl            # same state bucket, key prod/terraform.tfstate
Copy-Item terraform.tfvars.example terraform.tfvars
```

In `terraform.tfvars` set `initial_image_tag` to a tag the dev pipeline deployed (from the dev build name), and your email. Then:

```powershell
terraform init -backend-config="backend.hcl"
terraform fmt -recursive ..\..
terraform validate
terraform plan -out tfplan
terraform apply tfplan
```

Expect 20 to 35 minutes (Multi-AZ RDS and the two-node Redis are slow). Unlike dev, the services start immediately with two tasks each, on the tag you chose. When it finishes, `terraform output public_url` serves the game.

Cost: production sizing is roughly 10 to 14 USD a day (two NAT Gateways, Multi-AZ db.t4g.small, two cache.t4g.small nodes, four tasks). Destroy it when you are not using it; because of deletion protection, first set `deletion_protection = false` for the rds module in `envs/prod/main.tf`, apply, then destroy. A final snapshot is kept.

## 5. The production Jenkins job

```powershell
aws iam create-access-key --user-name neon-arena-prod-jenkins
```

In Jenkins: a credential `aws-neon-arena-prod` (Username with password: key id and secret), and a new Pipeline job `neon-arena-prod` with Script Path `ci/Jenkinsfile.prod`.

Run it with `IMAGE_TAG` set to a tag running in dev:

1. Prepare: preflight, then `verify-images.sh` confirms the tag exists for api, game and web.
2. Approval: the build pauses with "Deploy ... to PRODUCTION?". Click Deploy to prod (or Abort).
3. Migrate: the same migration task, on the prod database.
4. Blue-green deploy: two CodeDeploy deployments start. Watch them in CodeDeploy, Applications, `neon-arena-prod`, Deployments: Step 1 deploying the replacement task set, Step 2 test traffic, Step 3 rerouting production traffic, Step 4 waiting (the blue wait), Step 5 terminating the original task set.
5. Publish web and Smoke test, as in dev.

## 6. Exercises

1. Play a match in prod and deploy a new tag during it. The match continues to the end on the blue tasks; new matches start on green.
2. Watch the switch: EC2, Target Groups, `neon-arena-prod-api` and `neon-arena-prod-api-g`. Targets appear in green, become healthy, and then the listener rule on port 80 forwards to the green group.
3. Automatic rollback: deploy the broken-release commit from the session guide to dev first (it fails there too, which is the point), or test in prod with a tag whose API fails health checks. CodeDeploy marks the deployment Failed and keeps traffic on blue.
4. Manual rollback: run the prod job with the previous tag. It is the same blue-green flow, so it is also zero downtime.
5. Autoscaling: Application Auto Scaling in the console shows the policies. Generate load (for example `hey` or `ab` against `/api/v1/leaderboard`) and watch the api service scale out above 60% CPU and back in afterwards; the game service scales out but not in.

## 7. Common errors

| Symptom | Fix |
|---------|-----|
| `apply`: `data.aws_ecr_repository` not found | Apply dev first: prod reuses its repositories |
| `apply`: deployment group error about target groups or listener | Run `apply` again once the ALB and listener rules exist; then read the exact message (a listener must forward to the blue target group) |
| Prod job: `is not in ECR. Deploy it to dev first.` | Use a tag from a successful dev build |
| CodeDeploy stuck at Step 1 | The green tasks are not becoming healthy: ECS service events and the task logs, exactly as in dev |
| `AccessDenied` on `codedeploy:CreateDeployment` | The prod credential is not the `neon-arena-prod-jenkins` key, or the extra CodeDeploy policy was not applied |
| `terraform destroy` refuses the database | Deletion protection: turn it off in code and apply first (deliberately two steps) |

## 8. Exit checklist

- [ ] Prod applied; two tasks per service healthy; the public URL works.
- [ ] A tag promoted from dev through the approval step.
- [ ] A deployment during a live match: the match finished normally.
- [ ] A rollback to the previous tag.
- [ ] Autoscaling policies visible; the game service has scale-in disabled.
- [ ] Prod destroyed (or deliberately kept) with costs understood.
