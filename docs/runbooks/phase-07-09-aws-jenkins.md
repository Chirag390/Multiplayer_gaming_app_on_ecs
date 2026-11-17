# Phases 7-9 Runbook - AWS with Terraform, ECS Fargate, and the Jenkins Pipeline

This is the runbook for deploying Neon Arena to AWS and delivering every change through Jenkins. Do sections 1 to 6 before your session (about an hour, mostly waiting). Section 7 is the live demo.

## 1. What gets built

```mermaid
flowchart LR
  player["Player's browser"] -->|"HTTPS"| cf["CloudFront<br/>xxxx.cloudfront.net"]
  cf -->|"* (static site)"| s3[("S3 bucket<br/>private, OAC")]
  cf -->|"/api/* and /socket.io/*<br/>+ secret header"| alb["ALB<br/>CloudFront-only"]
  subgraph vpc["VPC 10.20.0.0/16 (ap-south-1, 2 AZs)"]
    alb --> api["ECS service: api<br/>Fargate, private subnets"]
    alb --> game["ECS service: game<br/>Fargate, private subnets"]
    api --> rds[("RDS PostgreSQL 16<br/>TLS, private DB subnets")]
    game --> rds
    api --> redis[("ElastiCache Redis 7<br/>TLS + AUTH")]
    game --> redis
  end
  jenkins["Your Jenkins"] -->|"push images"| ecr[("ECR<br/>api, game, web")]
  jenkins -->|"migrate task, update services"| api
  jenkins -->|"upload site, invalidate"| s3
  ecr --> api
  ecr --> game
```

How a commit reaches players:

```mermaid
flowchart LR
  c["git push"] --> t["Test<br/>lint, types, 124 tests, npm audit"]
  t --> b["Build images<br/>tag = commit SHA"]
  b --> s["Trivy scan<br/>fail on fixable CRITICAL"]
  s --> p["Push to ECR<br/>immutable tags"]
  p --> k["Backup database<br/>snapshot or pg_dump"]
  k --> m["Migrate<br/>one-off ECS task"]
  m --> d["Rolling deploy<br/>api + game"]
  d --> w["Publish site<br/>S3 + CloudFront"]
  w --> v["Smoke test<br/>site, API, WebSocket"]
```

Why this is a good way to deploy:

| Practice | Where | What it buys you |
|----------|-------|------------------|
| Image tag = commit SHA, immutable in ECR | build, push | You always know exactly which code is running; a tag can never be overwritten |
| Build once, deploy the same artefact | build, publish | The site served from S3 is copied out of the image that was scanned |
| Scan before push | Trivy | A known critical vulnerability never reaches ECR |
| Backup before every migration | backup | A migration that damages data can be undone: RDS snapshot or pg_dump to S3 (ADR 0013) |
| Migrations as their own task, before the deploy | migrate | A failed migration stops everything before players are affected (ADR 0008) |
| Rolling deploy, 100% min / 200% max | ECS | New tasks start and pass health checks before old ones stop: no downtime |
| Circuit breaker with rollback | ECS | A version that will not start rolls itself back; the pipeline reports it |
| Connection draining | ALB | API 30 s, game 120 s: live games are not cut mid-request |
| One-parameter rollback | `ROLLBACK_TO_TAG` | Redeploy any earlier version in minutes, without rebuilding |
| No secrets in Jenkins, images or Git | Secrets Manager, SSM | Jenkins holds one deploy-only key; settings are read from AWS |
| Least privilege | IAM | The Jenkins user can deploy this environment and nothing else |

## 2. Before you start

On your laptop, in PowerShell:

```powershell
aws sts get-caller-identity
terraform version
git --version
```

Expected: your account, Terraform `v1.10` or newer (install from https://developer.hashicorp.com/terraform/install if not), and Git.

Your Jenkins server needs Linux, Docker usable by the `jenkins` user, the AWS CLI v2, jq, git and curl (`ci/README.md` has the install commands). It also needs to reach GitHub, Docker Hub, npm and AWS.

The images are built for x86_64. If your Jenkins server is ARM (Graviton or Apple silicon), set `cpu_architecture = "ARM64"` in step 4.

## 3. Put the code on GitHub

Jenkins builds from Git, so the repository must be on GitHub. Skip what you have already done.

```powershell
cd "$HOME\Desktop\neon-arena"
git init -b main
git add .
git status
```

Check the list before committing: there must be no `.env`, `.env.local`, `terraform.tfvars`, `backend.hcl` or `*.tfstate` in it (`.gitignore` excludes them). Then:

```powershell
git commit -m "Neon Arena through Phase 9"
git remote add origin https://github.com/<your-user>/neon-arena.git
git push -u origin main
```

Create the empty repository on GitHub first. If it is private, Jenkins needs a GitHub credential (a personal access token with read access to the repository).

## 4. Phase 7: create the AWS environment with Terraform

### 4.1 State bucket (once per account)

```powershell
cd "$HOME\Desktop\neon-arena\infra\terraform\bootstrap"
terraform init
terraform apply
```

Type `yes`. Expected output: `state_bucket = "neon-arena-tfstate-<your-account-id>"`.

### 4.2 The dev environment

```powershell
cd ..\envs\dev
Copy-Item backend.hcl.example backend.hcl
Copy-Item terraform.tfvars.example terraform.tfvars
```

Edit `backend.hcl` (the bucket name from 4.1) and `terraform.tfvars` (your email for alarms and the budget). `data_store = "ec2"` is the default: PostgreSQL and Redis run in Docker on one private EC2 instance, and no RDS or ElastiCache is created (`docs/runbooks/learner-accounts.md`). Set `"managed"` only in an account that may create RDS and ElastiCache. Then:

```powershell
terraform init -backend-config="backend.hcl"
terraform fmt -recursive ..\..
terraform validate
terraform plan -out tfplan
```

`fmt` may rewrite whitespace in a few files (alignment only); commit that. `validate` must print `Success! The configuration is valid.`

Read the plan. Expected at the end: `Plan: about 125 to add, 0 to change, 0 to destroy`. Scroll through it and match what you see to the diagram in section 1: VPC and subnets, NAT, security groups, ALB, ECS cluster and services, RDS, ElastiCache, secrets, CloudFront, IAM, SSM parameters.

```powershell
terraform apply tfplan
```

This takes 15 to 25 minutes. RDS, ElastiCache and CloudFront are the slow ones. When it ends:

```powershell
terraform output
```

Expected: `public_url = "https://dxxxxxxxxxxxx.cloudfront.net"`, `jenkins_iam_user = "neon-arena-dev-jenkins"`, the ECR repositories and the cluster name. Opening the URL now shows an error page or nothing: no version has been deployed yet. The ECS services exist with 0 tasks; the first pipeline run starts them.

Check your email and confirm the SNS subscription, or alarms will not reach you.

### 4.3 What Terraform created, briefly

| Module | Resources |
|--------|-----------|
| networking | VPC, 6 subnets in 2 AZs, Internet Gateway, 1 NAT, route tables (DB tier has no internet route), S3 gateway endpoint |
| security-groups | alb (CloudFront prefix list only), api-tasks, game-tasks, rds, redis; every rule references another group |
| ecr | api, game, web: immutable tags, scan on push, keep last 20 |
| alb | ALB, 2 target groups, listener that forwards only `/api/*` and `/socket.io/*` with the secret header; everything else 403 |
| rds | PostgreSQL 16, db.t4g.micro, encrypted, `rds.force_ssl=1`, private |
| redis | Redis 7.1, cache.t4g.micro, TLS in transit, encrypted at rest, AUTH token |
| secrets | `JWT_ACCESS_SECRET`, `DATABASE_URL`, `REDIS_URL` in Secrets Manager |
| iam | task execution role (pull, logs, those 3 secrets), task roles (ECS Exec only) |
| cloudwatch | log groups (14 days), error-log metrics, alarms to SNS, monthly budget |
| ecs | cluster with Container Insights, api, game and migrate task definitions, 2 services with circuit breaker |
| frontend | private S3 bucket, CloudFront with OAC, SPA routing function, security headers |
| deployer | SSM deploy settings, least-privilege deploy policy (including the pre-migration backup), IAM user for Jenkins |
| selfhosted-data (data_store = ec2 only) | EC2 with PostgreSQL and Redis in Docker, separate data volume, recovery alarm, daily snapshots, backups bucket; replaces rds and redis |

## 5. Phase 9: set up Jenkins

### 5.1 An access key for the Jenkins user

```powershell
aws iam create-access-key --user-name neon-arena-dev-jenkins
```

Copy `AccessKeyId` and `SecretAccessKey`. The secret is shown only this once. Do not save it in a file.

### 5.2 The credential in Jenkins

Manage Jenkins, Credentials, System, Global credentials, Add Credentials:

- Kind: Username with password
- Username: the AccessKeyId
- Password: the SecretAccessKey
- ID: `aws-neon-arena-dev`
- Description: Neon Arena dev deployer

If the repository is private, add a second credential for GitHub (Username with password: your GitHub user and a personal access token).

### 5.3 The job

New Item, name `neon-arena-deploy`, type Pipeline. Under Pipeline:

- Definition: Pipeline script from SCM
- SCM: Git, Repository URL: your GitHub URL, credential if private
- Branch Specifier: `*/main`
- Script Path: `ci/Jenkinsfile`

Save.

### 5.4 Check the agent first

Build Now. The first build uses the default parameters, which are right for dev. Watch the Prepare stage:

```
==> Tools on this agent
docker client ..., server ...
aws-cli/2...
jq-1...
==> AWS identity (region ap-south-1)
| Arn | arn:aws:iam::<account>:user/neon-arena-dev-jenkins |
==> Deploy settings for 'dev'
cluster:  neon-arena-dev
```

If Prepare fails, the message names the missing tool or permission; section 8 has the fixes.

## 6. Phase 8: the first deployment (through the pipeline)

The first build continues past Prepare and deploys. Expected stage times: Test 3 to 5 min, Build images 3 to 5 min, Scan 2 to 4 min (the first run downloads Trivy's database), Push 1 to 3 min, Backup database 1 to 5 min (an RDS snapshot, or a pg_dump to S3), Migrate 1 to 2 min, Deploy 3 to 6 min, Publish under 1 min, Smoke test under 1 min.

What to watch while it runs:

- Migrate: `applied 0001_initial.sql` in the stage log. That came from a Fargate task that ran for a few seconds and stopped.
- Deploy: in the AWS console, ECS, cluster `neon-arena-dev`, service `api`, Deployments tab. The desired count goes from 0 to 1, a task starts, and it becomes healthy in the target group.
- Smoke test:

```
web:  site loads
api:  leaderboard answers (CloudFront -> ALB -> API -> PostgreSQL)
game: WebSocket upgrade works (CloudFront -> ALB -> game)
==> Deployed: https://dxxxxxxxxxxxx.cloudfront.net
```

Open the URL in a normal window and a private window, register two players, and play a match. That match is stored in RDS by the game task.

Also check:

```powershell
aws ecs describe-services --cluster neon-arena-dev --services api game --query "services[].[serviceName,runningCount,deployments[0].rolloutState]" --output table
aws logs tail /ecs/neon-arena-dev/api --since 10m
```

## 7. The session demo

Run section 6 before the session so everything is warm. Then, live:

### 7.1 A change goes out with zero downtime

1. Make a visible change, for example the headline in `apps/web/src/pages/Landing.tsx`. Commit and push.
2. Start a match between your two windows, then Build Now in Jenkins.
3. Walk through the stages as they run. During Deploy, open the service's Deployments tab: two deployments side by side (the new one PRIMARY, the old one ACTIVE) while the new tasks pass their health checks and the old ones drain.
4. When the build is green, refresh: the new headline is there, and nobody was disconnected from the API.

### 7.2 Rollback in one click

Build with Parameters, `ROLLBACK_TO_TAG` = the previous build's tag (in the build name, for example `#1 dev 3f9c2a1b7d4e`). It skips straight to Deploy and puts the old version back, site included.

### 7.3 The safety nets

- Immutable tags: rebuild the same commit and the Push stage says the tag is already in ECR and skips it.
- Circuit breaker: if a new version never becomes healthy, ECS rolls back by itself and the Deploy stage fails with `the circuit breaker rolled the deployment back`. To show it (allow about 6 minutes), change the API's `API_PORT` value from `"3000"` to `"4000"` in `infra/terraform/modules/ecs/main.tf`, `terraform apply`, then Build Now. The new API task listens on the wrong port, fails three health checks in a row, ECS gives up after three such tasks and returns to the previous revision; the old task served players the whole time. Then set it back to `"3000"`, apply, and build again.
- Security: Trivy output in the Scan stage; try opening `http://<alb_dns_name>/api/v1/leaderboard` directly. It times out, because only CloudFront can reach the ALB.

### 7.4 Scale the game across two tasks

```powershell
aws ecs update-service --cluster neon-arena-dev --service game --desired-count 2
```

When the second task is healthy, the load balancer spreads new WebSocket connections across both. Players of one room may now sit on different tasks, and the room still works: Redis relays between them (Phase 5, ADR 0004). Scale back to 1 afterwards.

## 8. Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| `terraform init`: `Error: Failed to get existing workspaces` / access denied | Wrong bucket in `backend.hcl`, or wrong AWS profile | Check `aws sts get-caller-identity` and the bucket name from 4.1 |
| `apply`: `InvalidParameterCombination ... t4g` or an engine version error | Instance type or version not offered in your region/account | Change `instance_class` / `node_type` in `envs/dev/main.tf` (for example `db.t3.micro`, `cache.t3.micro`) |
| `apply`: `Rules per security group limit reached` | Account quota of rules per security group below 60 | Request an increase to 100 in Service Quotas (VPC), or ask and we switch to an IP-free alternative |
| Prepare: `'jq' is not installed` / `docker cannot reach its daemon` | Agent tools | `ci/README.md`; add `jenkins` to the `docker` group and restart Jenkins |
| Prepare: `no deploy settings under /neon-arena/dev/deploy` | Terraform not applied, or a different region | Apply, and check the `AWS_REGION` parameter |
| Prepare: `AccessDenied` on `ssm:GetParametersByPath` | Wrong access key in the credential | Recreate the key for `neon-arena-dev-jenkins`, update the credential |
| Test: fails in `npm ci` | No internet from the agent to npm | Proxy or firewall on the Jenkins host |
| Build: `ADD ... global-bundle.pem` fails | Agent cannot reach `truststore.pki.rds.amazonaws.com` | Allow that host; it is the public RDS certificate bundle |
| Build on an ARM agent: `exec format error` in ECS | Images built for ARM, ECS expects x86 | `cpu_architecture = "ARM64"` in `terraform.tfvars`, apply, rebuild |
| Scan fails | A fixable CRITICAL vulnerability in an image | Read the table; usually rebuilding pulls a patched base image. Rerun |
| Backup: `backup failed on the data host` | data_store = ec2 and the host is not ready or its SSM agent is offline | `aws ssm describe-instance-information`; wait for first boot to finish (learner-accounts runbook, section 2) |
| Migrate: `migration failed` and `self-signed certificate` / `ENOTFOUND` | DB connection problem | `aws logs tail /ecs/neon-arena-dev/migrate`; the URL is in the `database_url` secret |
| Deploy: `did not stabilise in 10 minutes` | New tasks fail to start or fail health checks | ECS console, service, Events and stopped tasks' Status reason; then `aws logs tail /ecs/neon-arena-dev/api` |
| Task stopped: `ResourceInitializationError: unable to pull secrets or registry auth` | Tasks cannot reach Secrets Manager / ECR | NAT Gateway route and the `tasks_https` security group rule; check the app route table has `0.0.0.0/0 -> nat` |
| Smoke test: WebSocket `answered 403` | Request did not carry the CloudFront header | Make sure you test the CloudFront URL, not the ALB |
| Site shows the old version | Browser cache of `index.html` | Hard refresh. The pipeline invalidates `index.html`; propagation takes a minute |

Open a shell inside a running container for debugging (ECS Exec, no SSH):

```powershell
aws ecs execute-command --cluster neon-arena-dev --task <task-id> --container api --interactive --command "sh"
```

(Needs the Session Manager plugin for the AWS CLI on your laptop.)

## 9. Cost and teardown

Running, this environment costs roughly 3 to 4 USD a day (NAT Gateway, ALB, RDS, ElastiCache, two small Fargate tasks). The budget email warns you at 80% of the monthly limit.

Between sessions, either scale the services to zero (saves only the Fargate part):

```powershell
aws ecs update-service --cluster neon-arena-dev --service api --desired-count 0
aws ecs update-service --cluster neon-arena-dev --service game --desired-count 0
```

or remove everything (recommended; rebuilding is good practice):

```powershell
cd "$HOME\Desktop\neon-arena\infra\terraform\envs\dev"
terraform destroy
```

Expected: about 125 destroyed, 10 to 15 minutes (CloudFront is slowest). The state bucket from 4.1 stays. After a destroy and a new apply, run the pipeline once to deploy again; the next run sets the services back to 1 task each by itself.

`terraform destroy` also deletes the Jenkins user and its access key, so after a rebuild create a new key (5.1) and update the Jenkins credential.

## 10. Exit checklist

- [ ] `terraform plan` before every apply, read and understood.
- [ ] The pipeline ran green end to end; the smoke test printed all three lines.
- [ ] Two players played a match at the CloudFront URL; it appears in Match history.
- [ ] A second commit deployed with a rolling update while a match was running.
- [ ] A rollback with `ROLLBACK_TO_TAG` worked.
- [ ] The ALB DNS name cannot be reached directly.
- [ ] You know how to destroy the environment and did so after the session.
