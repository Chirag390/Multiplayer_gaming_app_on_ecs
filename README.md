# Neon Arena

A real-time multiplayer tank battle for up to eight players, in the browser on a desktop or a phone, built and operated the way a production team would do it: three-tier architecture, containers, Terraform, Jenkins CI/CD, ECS Fargate, rolling and blue-green deployments, monitoring, and security hardening.

The game is the workload. The engineering around it is the point. The circuit race from the earlier phases was removed so that one game could be made properly good (ADR 0014).

## Current status

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | Product design and architecture | Done |
| 2 | Frontend development | Done |
| 3 | Backend API development | Done |
| 4 | Multiplayer game implementation | Done |
| 5 | PostgreSQL and Redis integration | Done |
| 6 | Local Docker deployment | Done - verify with docker compose |
| 7 | AWS architecture and Terraform | Written - apply in your account |
| 8 | ECR and ECS deployment | Written - first deploy through the pipeline |
| 9 | Jenkins CI/CD pipeline | Written - run on your Jenkins |
| 10 | Production deployment strategies | Written - apply after the dev demo |
| 11 | Monitoring and observability | In progress - `/metrics` in both services; dashboards and alarms next |
| 12 | Security hardening and documentation | Not started |

## Run it now

Needs Node.js 22.12 or newer and Docker Desktop. From this folder, in PowerShell:

```powershell
npm install
npm test
```

Practice against bots, with no backend:

```powershell
npm run dev
```

Real multiplayer with stored accounts and matches. Start the databases once, create the schema, then three windows, one command each:

```powershell
npm run db:up
npm run migrate

npm run dev:api
npm run dev:game
Set-Content apps\web\.env.local "VITE_USE_MOCK_API=false"; npm run dev
```

Open http://localhost:5173 in a normal window and a private window, register two accounts, create a room in one and join it by code from the other. Full steps, expected output and troubleshooting are in `docs/runbooks/phase-05.md`. `npm run db:down` stops the databases; the data is kept.

The whole platform in production containers (`docs/runbooks/phase-06.md`):

```powershell
Copy-Item .env.example .env      # then set JWT_ACCESS_SECRET and POSTGRES_PASSWORD
docker compose up --build -d     # http://localhost:8080
```

On AWS with Terraform, ECS Fargate and the Jenkins pipeline: `docs/runbooks/phase-07-09-aws-jenkins.md`.

## How this project is run

You are deploying this yourself, so the split of work is fixed:

- Code, configuration, Terraform and pipeline files are written into this repository phase by phase, with the reasoning behind each decision.
- You run every command: installs, Docker builds, `terraform apply`, Jenkins setup, deployments, rollbacks. Nothing is deployed for you.
- Every phase ships a runbook in `docs/runbooks/` with the commands, the output you should see, how to verify it, and the errors you are most likely to hit.
- A phase is closed only when its exit criteria in `docs/07-roadmap.md` pass on your machine or your AWS account. Then we move on.

## Read in this order

1. `docs/01-product-design.md` - what we are building: game rules, screens, user flows.
2. `docs/02-architecture.md` - three tiers, components, how they talk, diagrams.
3. `docs/03-data-model.md` - PostgreSQL tables and Redis keys.
4. `docs/04-api-contract.md` - REST endpoints.
5. `docs/05-realtime-protocol.md` - Socket.IO events and the authoritative game loop.
6. `docs/06-aws-infrastructure-design.md` - VPC layout, security groups, ECS, data stores, cost.
7. `docs/07-roadmap.md` - the 12 phases with deliverables and exit criteria.
8. `docs/adr/` - architecture decision records: the decisions that are expensive to change, and why they were made.
9. `docs/runbooks/phase-01.md` - closing Phase 1 (tool checks, Git, GitHub).
10. `docs/runbooks/phase-02.md` - running, testing and understanding the frontend.
11. `docs/runbooks/phase-03.md` - running, testing and understanding the API.
12. `docs/runbooks/phase-04.md` - running the game server and playing real multiplayer.
13. `docs/runbooks/phase-05.md` - PostgreSQL, Redis, and one room shared by two game servers.
14. `docs/runbooks/phase-06.md` - production images and the full stack in Docker Compose.
15. `docs/runbooks/phase-07-09-aws-jenkins.md` - Terraform, ECS Fargate, and deploying every change through Jenkins.
16. `docs/runbooks/phase-10.md` - production: blue-green with CodeDeploy, autoscaling, promotion with approval.
17. `docs/runbooks/learner-accounts.md` - accounts without RDS or ElastiCache: PostgreSQL and Redis on one EC2, backups and restores.
18. `docs/pdf/` - the architecture overview and the session guide as PDFs.

## Repository layout

```
neon-arena/
├── apps/
│   └── web/                  React + Vite + Tailwind UI and the Phaser game client
├── services/
│   ├── api/                  Express REST API            (ECS service 1, port 3000)
│   └── game/                 Socket.IO game server       (ECS service 2, port 3001)
├── packages/
│   └── shared/               Event names, payload types, game constants, arena map
├── db/
│   └── migrations/           PostgreSQL schema migrations
├── docker/                   Compose support files (Nginx config, init scripts)
├── docker-compose.dev.yml    PostgreSQL and Redis for local development
├── docker-compose.yml        The whole platform in production containers
├── infra/
│   └── terraform/
│       ├── bootstrap/        S3 state bucket (applied once)
│       ├── modules/          networking, security-groups, iam, ecr, alb, ecs,
│       │                     rds, redis, cloudwatch, frontend
│       └── envs/
│           ├── dev/
│           └── prod/
├── ci/                       Jenkinsfile, pipeline scripts, the CI test image
├── monitoring/
│   ├── prometheus/
│   └── grafana/
├── scripts/                  Local and operational helper scripts
├── docs/                     Design docs, ADRs, runbooks, screenshots
├── .env.example              The configuration contract (names only, no real secrets)
├── .gitattributes            Forces LF line endings (important on Windows)
├── .gitignore
├── .editorconfig
└── .nvmrc                    Node.js major version
```

Each directory has a short README saying what goes in it and in which phase.

## Technology stack

| Layer | Choice |
|-------|--------|
| Frontend | React, Vite, TypeScript, Tailwind CSS, Phaser 3, Socket.IO client |
| API service | Node.js, Express, TypeScript, JWT, zod, pino, prom-client |
| Game service | Node.js, Socket.IO, TypeScript, Socket.IO Redis adapter |
| Data | PostgreSQL (RDS), Redis (ElastiCache) |
| Containers | Docker multi-stage builds, Docker Compose for local |
| Infrastructure | Terraform, VPC, ALB, ECS Fargate, ECR, RDS, ElastiCache, S3, CloudFront, Secrets Manager |
| CI/CD | Jenkins declarative pipeline, SonarQube, Trivy, npm audit, CodeDeploy for blue-green |
| Observability | CloudWatch logs, metrics, dashboards, alarms; then Prometheus and Grafana |

Exact package versions are pinned in `package-lock.json`. The frontend uses Phaser 3.90 (pinned exactly), React 19, Vite 8, Tailwind CSS 4 and TypeScript 6.
