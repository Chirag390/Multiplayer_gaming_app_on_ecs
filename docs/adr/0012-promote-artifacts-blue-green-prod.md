# ADR 0012 - Production promotes tested images and deploys blue-green

Status: Accepted (Phase 10)

## Context

Dev deploys with ECS rolling updates and the circuit breaker. That is safe for stateless services, but for the game service a rolling replacement ends the matches on each replaced task. A rolling deploy also cannot be undone instantly: rolling back is another rolling deploy. Separately, rebuilding images for production would mean prod runs something that was never tested in dev.

## Decision

- Build once, promote the same artefact. The dev pipeline builds, tests, scans and runs each image. The prod pipeline (`ci/Jenkinsfile.prod`) only deploys a tag that already exists in the shared ECR repositories, after a manual approval.
- Production services use the CodeDeploy deployment controller (`modules/ecs-bluegreen`). Each deployment starts a complete green task set in a second target group, waits for it to be healthy, switches the ALB rules to it at once, and keeps the blue tasks for 1 minute (api) or 5 minutes (game) so live matches finish.
- A failed deployment, or the 5xx alarm during one, makes CodeDeploy switch traffic back to blue automatically. A deliberate rollback is a prod run with an older tag.
- A private test listener (port 9000, closed to the internet) always targets green, which CodeDeploy uses as its test route.
- The ALB listener rules ignore changes to their actions in Terraform, because CodeDeploy owns which target group is live.

## Consequences

- Prod never runs an image that did not pass the dev pipeline.
- Players in a match during a game deployment finish it on the old tasks.
- Blue-green needs double capacity during a deployment, for a few minutes.
- Dev keeps the simpler rolling strategy (`modules/ecs`). The two ECS modules share task definitions by copy for now; dev moves to the blue-green module once it has proven itself in prod.
- The prod deploy user can technically push to the shared ECR repositories (the deployer module grants push); narrowing that is a Phase 12 hardening item.
