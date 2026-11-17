# ci

The Jenkins pipeline that takes a commit to production-like AWS: test, build, scan, push, migrate, deploy, publish, verify.

| File | What it does |
|------|--------------|
| `Jenkinsfile` | The pipeline. Orders the scripts below; holds no deployment logic itself |
| `test.Dockerfile` | Lint, typecheck, all tests and `npm audit`, run inside a throwaway image build |
| `scripts/common.sh` | Shared helpers: reads deploy settings from SSM, ECR login, task definition update |
| `scripts/preflight.sh` | Checks the agent's tools, AWS identity and the environment's settings |
| `scripts/test.sh` | Builds `test.Dockerfile`; any failing check fails the pipeline |
| `scripts/build-images.sh` | Builds api, game and web images, tagged with the commit SHA |
| `scripts/scan-images.sh` | Trivy: reports HIGH and CRITICAL vulnerabilities and secrets; fails on fixable CRITICAL |
| `scripts/push-images.sh` | Pushes to ECR (immutable tags; an existing tag is skipped, not overwritten) |
| `scripts/backup-db.sh` | Before migrating: an RDS snapshot (managed) or a `pg_dump` to S3 through SSM (self-hosted data host) |
| `scripts/restore-db.sh` | By hand, self-hosted only: lists backups, and restores one onto the data host |
| `scripts/migrate.sh` | Runs database migrations as a one-off ECS task and waits for exit code 0 |
| `scripts/deploy-services.sh` | Rolling deployment of api and game; fails if ECS rolled back |
| `scripts/publish-web.sh` | Copies the site out of the web image, uploads to S3, invalidates `index.html` |
| `scripts/smoke-test.sh` | Through CloudFront: site, API with database, WebSocket upgrade to the game |
| `scripts/sonar.sh` | Optional SonarQube analysis |
| `Jenkinsfile.prod` | Production (Phase 10): verify the tag, manual approval, migrate, blue-green deploy, publish, smoke test. Builds nothing |
| `scripts/verify-images.sh` | Prod: refuses a tag that the dev pipeline has not already pushed |
| `scripts/deploy-bluegreen.sh` | Prod: CodeDeploy blue-green deployments of api and game; reports automatic rollbacks |

## What the agent needs

Linux, bash 4+, git, curl, jq, the AWS CLI v2, and Docker the `jenkins` user can use. On Ubuntu:

```bash
sudo apt-get update && sudo apt-get install -y jq curl git unzip
curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o awscliv2.zip && unzip -q awscliv2.zip && sudo ./aws/install
sudo usermod -aG docker jenkins && sudo systemctl restart jenkins
```

Plugins: the standard "suggested plugins" set is enough (Pipeline, Git, Credentials Binding).

## Deploy settings come from AWS, not from Jenkins

Terraform writes everything the pipeline needs (cluster, services, subnets, repositories, bucket, distribution) to SSM Parameter Store under `/neon-arena/<env>/deploy/`. The job needs only an AWS credential and the environment name. Rebuild the environment and the next run picks up the new IDs by itself.

## Running a step by hand

Every script runs outside Jenkins too, from bash with AWS credentials (Git Bash, WSL, or the Jenkins host):

```bash
export DEPLOY_ENV=dev AWS_REGION=ap-south-1
bash ci/scripts/preflight.sh
IMAGE_TAG=<an existing tag> bash ci/scripts/deploy-services.sh
```

## Two jobs

- `neon-arena-deploy` (`Jenkinsfile`): every commit to dev. Builds, tests, scans, pushes, deploys with rolling updates.
- `neon-arena-prod` (`Jenkinsfile.prod`): promotes a tag that already passed dev, after approval, with blue-green deployments (ADR 0012).

## Rollback

Run the job with `ROLLBACK_TO_TAG` set to an earlier commit SHA (the build names show them). It skips test, build, scan, push and migrate, and redeploys those images and that site. Separately, if a new version fails its health checks, the ECS circuit breaker rolls the service back by itself and the pipeline fails.
