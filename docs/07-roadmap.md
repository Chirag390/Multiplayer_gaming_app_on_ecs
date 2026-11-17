# 07 - Implementation Roadmap

Twelve phases. Each one ends with something you can run and prove, and each one produces a runbook in `docs/runbooks/phase-NN.md` containing: objective, architecture, directory structure, the files added, explanation of the important parts, commands, expected output, tests, common errors, and the exit checklist.

"You run" lists what you do with your own hands in that phase. That is where the learning is.

## Phase 1 - Product design and architecture (this phase)

- Deliverables: design docs 01 to 07, ADRs 0001 to 0008, repository skeleton, configuration contract (`.env.example`).
- You run: tool version checks, `git init`, first commit, push to your GitHub.
- Exit criteria: you have read the docs, the repository is on GitHub, and you approve or change the decisions in section 7 of `02-architecture.md`.

## Phase 2 - Frontend development

- Deliverables: `apps/web` with Vite, React, TypeScript, Tailwind; neon design system (colors, glow, buttons, cards, inputs); every screen from the product design with routing and form validation; API client with token refresh; mocked data layer so every screen works before the backend exists; `packages/shared` with the contract types, validation schemas and the game simulation; both games (Battle and Race) playable as practice games against bots, so gameplay can be tried before the server exists.
- You run: `npm install`, `npm run dev`, `npm run build`, `npm run lint`, `npm test`.
- Exit criteria: all screens reachable and responsive at 360 px and 1440 px; production build succeeds; no TypeScript errors.
- You learn: what a static frontend build actually is (the thing that later goes to S3), and build-time versus run-time configuration.

## Phase 3 - Backend API development

- Deliverables: `services/api` with Express and TypeScript; register, login, refresh, logout; profile, stats, match history, leaderboard, room create/join endpoints per `04-api-contract.md`; zod validation, error middleware, pino logging with request IDs, helmet, rate limiting, `/health`, `/ready`; unit and integration tests. Data access sits behind repository interfaces with in-memory implementations so the API runs before the databases exist.
- You run: the API locally, the test suite, and every endpoint with curl or the provided `.http` file.
- Exit criteria: all endpoints return the documented shapes and error codes; tests pass; frontend talks to the real API for auth and rooms.
- You learn: how the frontend and backend communicate, JWT in practice, and why liveness and readiness are different endpoints.

## Phase 4 - Multiplayer game implementation

- Deliverables: `services/game` with Socket.IO; handshake auth; rooms and lobby; one fixed-timestep loop per room running the room's game, the battle simulation or the race simulation from `packages/shared`; countdown, end of game, results, rematch; both Phaser scenes switched from the local driver to server snapshots, with prediction and interpolation; simulation unit tests.
- You run: two or more browser windows against a local game server and play a full match.
- Exit criteria: a complete battle and a complete race from lobby to results to rematch with 2+ players; a tampered client cannot move faster, fire faster or skip laps; tick duration under 5 ms locally.
- You learn: how real-time multiplayer works end to end, and why the server must be authoritative.

## Phase 5 - PostgreSQL and Redis integration

- Deliverables: migrations for all tables; PostgreSQL repositories replacing the in-memory ones; the game service writing results to PostgreSQL itself, and the temporary `/internal/matches` endpoint removed (ADR 0010); Redis for rooms, room status and seats, instance presence, rate limiting and the leaderboard cache; match persistence in one transaction; Socket.IO Redis adapter and the cross-task relay (ADR 0004); graceful shutdown in both services.
- You run: PostgreSQL and Redis in containers, migrations (applied, then re-run to see that nothing changes; forward-only, ADR 0008), `psql` and `redis-cli` to inspect what the app wrote, two game server processes at once to prove the relay.
- Exit criteria: data survives a service restart; leaderboard and history reflect played matches; a room works with its players split across two game processes.
- You learn: what belongs in a database versus a cache, and how migrations are versioned.

## Phase 6 - Local Docker deployment

- Deliverables: multi-stage Dockerfiles for web, api, game with non-root users and health checks; `.dockerignore`; `docker-compose.yml` with web (Nginx), api, game, postgres, redis, a migration job, named volumes, a private network and health-gated startup order; Nginx reverse proxy that mirrors the CloudFront path routing.
- You run: `docker compose build`, `up`, `ps`, `logs`, `exec`; inspect image sizes and layers; break a health check on purpose and watch Compose react.
- Exit criteria: `docker compose up` on a clean machine gives a playable game at `http://localhost:8080`; images run as non-root; data persists across `down` and `up`.
- You learn: how containers are built, why multi-stage builds matter, container networking and health checks.

## Phase 7 - AWS architecture and Terraform

- Deliverables: bootstrap stack for the state bucket; modules for networking, security groups, IAM, ECR, ALB, ECS, RDS, Redis, CloudWatch, frontend; `envs/dev` and `envs/prod`; every resource explained in the Terraform documentation.
- You run: AWS Budgets alert first, then `terraform init`, `fmt`, `validate`, `plan`, `apply`, and `destroy`. You read the plan before every apply.
- Exit criteria: dev environment applies cleanly from nothing and destroys cleanly back to nothing; you can explain every resource in the plan.
- You learn: how Terraform provisions AWS infrastructure, remote state and locking, modules, and what each networking piece is for.

## Phase 8 - ECR and ECS deployment

- Deliverables: manual deployment procedure: build, tag with the commit SHA, push to ECR, run the migration task, register task definitions, update services, sync the frontend to S3, invalidate CloudFront; secrets wired from Secrets Manager.
- You run: every step by hand with the AWS CLI. Doing it manually once is what makes the Jenkins pipeline understandable.
- Exit criteria: the game is playable at the CloudFront URL; tasks are healthy in both target groups; logs are in CloudWatch; first deployment screenshots captured.
- You learn: how images get to ECR, how ECS turns a task definition into running containers, and how to debug a task that will not start.

## Phase 9 - Jenkins CI/CD pipeline

- Deliverables: tooling host setup (Jenkins and SonarQube in containers, IAM instance profile, SSM access); declarative `Jenkinsfile` with all 13 required stages; SonarQube quality gate; npm audit and Trivy gates; SHA tagging; dev deploy; manual approval; prod deploy; health verification; notifications; shared pipeline scripts in `ci/`.
- You run: Jenkins installation and configuration, credentials setup, GitHub webhook, first green build, and a deliberately failing build for each gate.
- Exit criteria: a push to `main` deploys to dev with no manual steps; prod waits for approval; a failing test, a failed quality gate and a critical vulnerability each stop the pipeline.
- You learn: how Jenkins automates everything you did by hand in Phase 8, and how to keep credentials out of pipelines.

## Phase 10 - Production deployment strategies

- Deliverables: tuned rolling deployment (minimum healthy percent, maximum percent, health checks, circuit breaker, automatic rollback); then blue-green with CodeDeploy: second target group, test listener, `appspec.yaml`, traffic shifting, termination wait; rollback runbook.
- You run: a good rolling deploy; a broken image to trigger the circuit breaker; a blue-green deploy while a match is in progress; a manual rollback.
- Exit criteria: you have watched an automatic rollback happen; you have watched traffic switch from blue to green; live matches survive a blue-green deployment of the game service; rollback takes under 5 minutes.
- You learn: how rolling and blue-green deployments actually behave, and how rollback is performed.

## Phase 11 - Monitoring and observability

- Deliverables: CloudWatch dashboard and alarms for ECS, ALB, RDS, Redis and application errors; SNS notifications; Logs Insights queries; `/metrics` in both services (active players, active rooms, total matches, API request count and latency, WebSocket connections, game server errors, tick duration); Prometheus and Grafana deployment; provisioned Grafana dashboard; incident investigation runbook.
- You run: a load script to move the graphs; an induced failure (kill a task, exhaust database connections) and the investigation from alarm to root cause.
- Exit criteria: every required metric is visible; at least one alarm has fired and notified you; you have traced one failing request from the browser to a log line by request ID.
- You learn: how monitoring and alerting work, and how production issues are investigated.

## Phase 12 - Security hardening and documentation

- Deliverables: security review against the requirement list (HTTPS, hashing, least-privilege IAM, Secrets Manager, private data tier, restricted security groups, image and dependency scanning, rate limiting, validation, headers, non-root containers); IAM policy tightening; secret rotation procedure; complete documentation set: architecture, AWS infrastructure, Docker, Jenkins, Terraform, deployment guide, monitoring guide, security, troubleshooting, rollback; final screenshots.
- You run: the security checklist, with evidence for each item.
- Exit criteria: every checklist item has evidence; a new engineer could deploy the project from the README alone.
- You learn: how to prove a system is secure rather than assume it.

## Dependencies between phases

```mermaid
flowchart LR
  p1["1 Design"] --> p2["2 Frontend"]
  p1 --> p3["3 API"]
  p2 --> p4["4 Game"]
  p3 --> p4
  p4 --> p5["5 Data"]
  p5 --> p6["6 Docker"]
  p6 --> p7["7 Terraform"]
  p7 --> p8["8 ECS deploy"]
  p8 --> p9["9 Jenkins"]
  p9 --> p10["10 Strategies"]
  p10 --> p11["11 Monitoring"]
  p11 --> p12["12 Security + docs"]
```

## Risks tracked from day one

| Risk | Phase it bites | Mitigation |
|------|----------------|------------|
| AWS bill from resources left running | 7 onward | Budget alert, destroy after each session, cost table in `06` |
| Live matches cut during game service deploys | 10 | SIGTERM drain, blue-green with termination wait |
| CRLF line endings breaking containers on Windows | 6 | `.gitattributes` forces LF from the first commit |
| Native module builds (argon2) failing in slim images | 6 | Build stage with toolchain, runtime stage without |
| Client IP lost behind CloudFront and ALB | 3, 8 | Explicit `trust proxy` configuration, tested |
| SonarQube memory needs on the tooling host | 9 | Size the instance for it; stop it when idle |
| Migrations that break the previous release | 8 onward | Expand-then-contract rule (ADR 0008) |
