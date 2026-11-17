# 06 - AWS Infrastructure Design

This is the design implemented by the Terraform in `infra/terraform` (Phase 7). Section 10 lists where the implementation deliberately differs from the first draft of this design, and why.

Default region: `ap-south-1` (Mumbai). It is a Terraform variable; change it in one place.

## 1. Network

| Environment | VPC CIDR |
|-------------|----------|
| dev | 10.20.0.0/16 |
| prod | 10.30.0.0/16 |

Subnets (dev shown; prod uses 10.30.x.x with the same layout):

| Subnet | AZ a | AZ b | Route to internet | What lives there |
|--------|------|------|-------------------|------------------|
| Public | 10.20.0.0/24 | 10.20.1.0/24 | Internet Gateway | ALB, NAT Gateway |
| Private application | 10.20.10.0/24 | 10.20.11.0/24 | NAT Gateway (outbound only) | ECS Fargate tasks |
| Private database | 10.20.20.0/24 | 10.20.21.0/24 | None | RDS, ElastiCache |

Why each piece exists:

- VPC: the isolated network boundary for the environment. Separate CIDRs per environment so they could be peered later without overlap.
- Two Availability Zones: an ALB requires subnets in at least two AZs, and RDS subnet groups do too. It is also the minimum for surviving an AZ failure.
- Internet Gateway: gives the public subnets a route to and from the internet. Only the ALB and NAT use it.
- NAT Gateway: lets tasks in private subnets make outbound calls (pull images from ECR, read Secrets Manager, ship logs) without being reachable from the internet. Dev uses one NAT; prod uses one per AZ so an AZ failure does not cut outbound access for the other.
- Route tables: one public table (default route to the Internet Gateway), one private application table per NAT (default route to that NAT), one database table with no default route at all.
- Database subnets with no internet route: even a misconfigured security group cannot expose the database, because there is no path.

## 2. Security groups

Rules reference other security groups, not IP ranges, so they stay correct as tasks come and go.

| Security group | Inbound | From |
|----------------|---------|------|
| alb | 443 (or 80 when no custom domain) | CloudFront origin-facing managed prefix list |
| api-tasks | 3000 | alb |
| game-tasks | 3001 | alb |
| rds | 5432 | api-tasks, game-tasks |
| redis | 6379 | api-tasks, game-tasks |

Outbound: tasks may reach 443 anywhere (AWS APIs through NAT), 5432 to rds, 6379 to redis. RDS and Redis have no outbound rules.

Nothing accepts traffic from 0.0.0.0/0. The ALB is internet-facing by placement but only CloudFront can reach it. A request that bypasses CloudFront and hits the ALB DNS name directly is dropped at the security group.

## 3. Edge and load balancing

CloudFront distribution, three behaviours:

| Path | Origin | Caching | Notes |
|------|--------|---------|-------|
| Default `*` | S3 bucket (private, Origin Access Control) | Long cache for hashed assets, no cache for `index.html` | SPA fallback: 403/404 return `index.html` |
| `/api/*` | ALB | Disabled | All methods, forwards Authorization header, cookies, query string |
| `/socket.io/*` | ALB | Disabled | WebSocket upgrade passes through |

HTTPS:

- Without a custom domain: players use the `*.cloudfront.net` name, which already has a certificate, so the browser connection is HTTPS. CloudFront then talks to the ALB on port 80, and the ALB accepts only CloudFront. That hop is not encrypted. It is acceptable for the dev environment because it needs no domain or certificate; it is not acceptable for prod, which is why the prod configuration requires a custom domain.
- With a custom domain: Route 53 alias record to CloudFront, ACM certificate in us-east-1 for CloudFront, a second ACM certificate in the home region for the ALB, and CloudFront switches to HTTPS on port 443 to the origin. Controlled by one Terraform variable.

Application Load Balancer:

| Setting | Value | Reason |
|---------|-------|--------|
| Scheme | Internet-facing, in public subnets | CloudFront must be able to reach it |
| Listener rules | `/api/*` to API target group, `/socket.io/*` to game target group, default 404 | Only required endpoints are exposed |
| Target type | `ip` | Required for Fargate (awsvpc networking) |
| API health check | `GET /health` on 3000, interval 15 s, healthy 2, unhealthy 3 | |
| Game health check | `GET /health` on 3001, same thresholds | |
| Idle timeout | 120 s | Above the 25 s Socket.IO ping interval, so live sockets are never idle-closed |
| API deregistration delay | 30 s | Requests are short |
| Game deregistration delay | 120 s | Matches the drain window |
| Stickiness | Off | WebSocket-only transport does not need it (ADR 0005) |

## 4. Compute: ECS Fargate

One cluster per environment, two services.

| Setting | API service | Game service |
|---------|-------------|--------------|
| Task size (dev) | 0.25 vCPU, 512 MB | 0.5 vCPU, 1 GB |
| Desired count dev / prod | 1 / 2 | 1 / 2 |
| Container port | 3000 | 3001 |
| Scaling signal | CPU target tracking at 60% | Custom metric: active rooms per task |
| Rolling deploy: minimum healthy / maximum | 100% / 200% | 100% / 200% |
| Circuit breaker with rollback | On | On |
| stopTimeout | 30 s | 120 s |
| Health check grace period | 30 s | 30 s |

Two IAM roles per task, and the difference matters:

- Task execution role: used by ECS itself to pull the image from ECR, write to CloudWatch Logs, and read the specific secrets named in the task definition. Your application code never sees it.
- Task role: the identity of your running code. Starts empty and gets only what the code calls (later: `cloudwatch:PutMetricData` for the custom scaling metric).

Configuration reaches the container two ways: plain values in `environment`, secret values in `secrets` with a Secrets Manager ARN. ECS resolves the secret at task start; the value never appears in the task definition, in Terraform state for the task, or in Git.

ECR: three repositories (`neon-arena/web`, `neon-arena/api`, `neon-arena/game`), scan on push, immutable tags, lifecycle policy keeping the last 20 images. The web image is what Compose runs locally and what the pipeline scans; in AWS the same build output is synced to S3 instead of running as a container.

## 5. Data stores

| Setting | dev | prod |
|---------|-----|------|
| RDS engine | PostgreSQL | PostgreSQL |
| RDS instance | db.t4g.micro, single-AZ, 20 GB gp3 | db.t4g.small, Multi-AZ, 50 GB gp3 |
| RDS backups | 1 day | 7 days, deletion protection on |
| RDS master password | Managed by RDS in Secrets Manager | Same, with rotation |
| RDS encryption | At rest (KMS), TLS required in transit | Same |
| ElastiCache | 1 node cache.t4g.micro, cluster mode disabled | Replication group, 2 nodes, automatic failover, cluster mode disabled (ADR 0004) |
| ElastiCache encryption | In transit and at rest | Same |

Secrets Manager holds: the RDS master credentials (created by RDS), the application `DATABASE_URL`, and `JWT_ACCESS_SECRET`.

## 6. Observability baseline

- CloudWatch log groups `/ecs/neon-arena-{env}/api` and `/ecs/neon-arena-{env}/game`, 14 days retention in dev, 90 in prod. Logs are JSON, so Logs Insights can filter by `requestId`, `level`, `roomCode`.
- Container Insights on the cluster.
- Alarms to an SNS topic (email): ECS CPU and memory above 80%, running task count below desired, ALB 5xx rate, target response time p95, unhealthy host count, RDS CPU and connection count, Redis memory, and a log metric filter on `level = error`.
- Phase 11 adds Prometheus and Grafana on top for the application metrics.

## 7. Terraform layout and state

- `bootstrap/` creates one S3 bucket: versioning on, encryption on, all public access blocked. Applied once with local state.
- `envs/dev` and `envs/prod` are separate root modules with separate state keys (`dev/terraform.tfstate`, `prod/terraform.tfstate`) in that bucket.
- Locking uses the S3 backend's native lockfile (`use_lockfile = true`). No DynamoDB table.
- Modules take inputs and expose outputs; environments only wire modules together and set sizes.

```hcl
terraform {
  backend "s3" {
    bucket       = "neon-arena-tfstate-<account-id>"
    key          = "dev/terraform.tfstate"
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true
  }
}
```

## 8. CI/CD tooling placement

One EC2 instance ("tooling host") runs Jenkins and SonarQube as containers. It gets an IAM instance profile scoped to: push to the three ECR repositories, register task definitions, update the two ECS services, pass the two task roles, sync the frontend bucket, create a CloudFront invalidation, and trigger CodeDeploy. Access is through SSM Session Manager; port 22 stays closed. Sizing and setup are Phase 9.

## 9. Cost awareness

You pay for this stack by the hour whether or not anyone is playing. Approximate on-demand figures for a US region, to give you the proportions; check the AWS Pricing Calculator for Mumbai before you apply.

| Resource (dev) | Rough cost per day |
|----------------|--------------------|
| NAT Gateway (1) | about 1.10 USD plus data processing |
| Application Load Balancer | about 0.55 USD plus usage |
| RDS db.t4g.micro | about 0.40 USD plus storage |
| ElastiCache cache.t4g.micro | about 0.40 USD |
| Fargate: API 0.25 vCPU + game 0.5 vCPU | about 0.90 USD |
| Tooling host (Jenkins + SonarQube) | about 2 USD while running |
| CloudFront, S3, ECR, CloudWatch, Secrets Manager | Cents at this scale |

Operating rules for a learning account:

- `terraform destroy` the dev environment at the end of every working session. Rebuilding it is the practice.
- Stop the tooling host when you are not running pipelines.
- The NAT Gateway is the largest fixed network cost. Phase 7 includes an optional variable to swap it for VPC endpoints (ECR, S3, CloudWatch Logs, Secrets Manager). Interface endpoints are billed per endpoint per AZ, so this is not automatically cheaper; the exercise is to price both designs and understand when each one wins.
- Set an AWS Budgets alert before the first `terraform apply`. It is step one of the Phase 7 runbook.

## 10. Implementation notes (Phase 7)

Where the Terraform differs from the first draft above, deliberately:

| Topic | Draft | Implemented | Why |
|-------|-------|-------------|-----|
| SPA fallback | CloudFront custom error responses (403/404 to `index.html`) | A CloudFront Function on the default (S3) behaviour rewrites extension-less paths to `/index.html` | Custom error responses apply to the whole distribution, so a real API 404 (`ROOM_NOT_FOUND`) would have become the HTML page |
| RDS master password | Managed by RDS in Secrets Manager | Generated by Terraform (`random_password`), used to build the `DATABASE_URL` secret | The application needs a ready-made connection URL; with an RDS-managed password Terraform cannot build it. The password is in the encrypted, private state bucket. Rotation is a Phase 12 item |
| Database TLS | TLS required | Also verified: `sslmode=verify-full` with the RDS CA bundle baked into the images | Encryption without verification would accept an impostor server |
| ALB access | CloudFront prefix list | Prefix list plus a secret `X-Origin-Verify` header checked by the listener rules | The prefix list admits any CloudFront distribution, including someone else's; the header admits only ours |
| CI/CD host | Tooling EC2 instance created by Terraform | Your existing Jenkins server, with a least-privilege IAM user (`neon-arena-dev-jenkins`) | Uses the Jenkins you already run. Moving to an instance role is a change of credential only |
| Pipeline settings | Configured in Jenkins | Published by Terraform to SSM Parameter Store, `/neon-arena/<env>/deploy/` (ADR 0011) | Nothing to reconfigure when an environment is rebuilt |
| Task definitions | Managed by Terraform | Terraform creates the first revision; the pipeline registers each deployment's revision; services ignore those changes in Terraform (ADR 0011) | A `terraform apply` must never roll back a deployment |
| Autoscaling and blue-green | In the table in section 4 | Not yet: fixed desired counts, rolling deployments | Phase 10 |
