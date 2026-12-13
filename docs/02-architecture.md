# 02 - Architecture

The Mermaid diagrams in this file render on GitHub and in VS Code (install the "Markdown Preview Mermaid Support" extension, then press Ctrl+Shift+V).

## 1. Three tiers

| Tier | What runs there | Where it runs in AWS | State |
|------|-----------------|----------------------|-------|
| Presentation | React app + Phaser game client | Static files on S3, served by CloudFront | None on the server; token in browser memory |
| Application | API service (REST), Game service (Socket.IO) | Two independent ECS Fargate services in private subnets | API: stateless. Game: in-memory room state |
| Data | PostgreSQL, Redis | RDS and ElastiCache in private database subnets | Durable (PostgreSQL), ephemeral (Redis) |

Rules that keep the tiers honest:

- The browser never talks to PostgreSQL or Redis. It only talks to the API (HTTPS) and the game service (WebSocket).
- The API never calls the game service, and neither holds a session with the other. They share a signing secret for tokens and coordinate only through Redis (room records, room status, seats). Either one can be deployed, scaled or restarted without touching the other. The game service writes finished games to PostgreSQL itself; the API reads them.
- Only the application tier can reach the data tier. This is enforced by security groups, not by convention.

```mermaid
flowchart LR
  subgraph P["Presentation tier"]
    web["React UI + Phaser client"]
  end
  subgraph A["Application tier"]
    api["API service - REST - port 3000"]
    game["Game service - Socket.IO - port 3001"]
  end
  subgraph D["Data tier"]
    pg[("PostgreSQL")]
    rd[("Redis")]
  end
  web -->|"HTTPS /api/v1"| api
  web -->|"WebSocket /socket.io"| game
  api --> pg
  api --> rd
  game --> pg
  game --> rd
```

## 2. Components and responsibilities

### apps/web (presentation)

- React Router pages for every screen in `01-product-design.md`.
- An API client (fetch wrapper) that attaches the access token and transparently refreshes it on a 401.
- A socket client that connects only when the player enters a room.
- A Phaser scene mounted inside a React component. React owns the HUD and menus; Phaser owns the canvas. They communicate through a small event emitter, never by sharing React state with the game loop.
- Client-side prediction for the local player and interpolation for everyone else (see `05-realtime-protocol.md`).

### services/api (application, stateless)

- Auth: register, login, refresh, logout. Passwords hashed with argon2id.
- Profiles, stats, match history, leaderboard (reads PostgreSQL, caches the leaderboard in Redis).
- Room create and join: writes and checks room records in Redis, returns a short-lived room ticket.
- Cross-cutting: zod request validation, helmet headers, Redis-backed rate limiting, pino JSON logs with a request ID, `/health`, `/ready`, `/metrics`.
- Holds no in-memory state, so any number of tasks can run behind the load balancer.

### services/game (application, stateful per room)

- Authenticates the socket handshake with the access token, then admits the player to a room with the room ticket.
- Runs one simulation loop per active room at 30 ticks per second, applying inputs, moving players and projectiles, resolving collisions and pickups, applying damage, handling eliminations and respawns. A room hosts the battle, the only game since the race was removed (ADR 0014).
- Broadcasts snapshots at 20 per second and discrete events as they happen.
- At match end, writes the match and per-player results to PostgreSQL in one transaction and invalidates the leaderboard cache.
- Keeps room status and seats current in Redis so the API can answer "does this room exist, is it full, is it in a match".
- With several tasks: records which task owns each room, relays events for rooms it does not own to the owner, and broadcasts through the Socket.IO Redis adapter (ADR 0004).

### packages/shared

One TypeScript package imported by all three. It contains event names, payload types, game constants (speeds, radii, damage) and the arena map. The client and server cannot drift apart on the contract because they compile against the same file.

## 3. Communication paths

| From | To | Protocol | Path | Auth |
|------|----|----------|------|------|
| Browser | CloudFront | HTTPS | `/*` | None (static files) |
| Browser | API | HTTPS | `/api/v1/*` | Bearer access token (JWT) |
| Browser | Game | WebSocket (wss) | `/socket.io/*` | Access token in handshake, room ticket on join |
| API | PostgreSQL | TCP 5432, TLS | - | Database credentials from Secrets Manager |
| API, Game | Redis | TCP 6379, TLS in AWS | - | Network isolation (security group) |
| Game | PostgreSQL | TCP 5432, TLS | - | Database credentials from Secrets Manager |
| Game task | Game task | Redis pub/sub | Socket.IO Redis adapter | - |

Single origin: CloudFront serves the frontend and also forwards `/api/*` and `/socket.io/*` to the load balancer. The browser sees one domain, so there is no CORS configuration in production and the refresh cookie is first-party.

## 4. Join-and-play sequence

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant API as API service
  participant R as Redis
  participant G as Game service
  participant PG as PostgreSQL

  B->>API: POST /api/v1/rooms/ABC123/join (Bearer token)
  API->>R: read room ABC123, check status and player count
  R-->>API: lobby, 3 of 8
  API-->>B: 200 with roomTicket (valid 60 s)
  B->>G: WebSocket connect (access token in handshake)
  G-->>B: connected
  B->>G: room:join (roomTicket)
  G->>R: add player to room, set presence
  G-->>B: room:state (roster)
  Note over B,G: host emits match:start
  G-->>B: match:countdown 5..1
  G-->>B: match:started
  loop every client frame
    B->>G: player:input (seq, keys, aim, fire)
  end
  loop 20 times per second
    G-->>B: state:snapshot (tick, players, projectiles, lastSeq)
  end
  G-->>B: player:eliminated, score:update (as they happen)
  Note over G: timer reaches zero
  G->>PG: insert match and results, update stats (one transaction)
  G->>R: update leaderboard cache
  G-->>B: match:end (results, winner)
```

## 5. AWS deployment view

```mermaid
flowchart TB
  user(["Player browser"])
  r53["Route 53 (only with a custom domain)"]
  cf["CloudFront distribution"]
  s3[("S3 bucket - frontend build")]

  subgraph vpc["VPC - two Availability Zones"]
    subgraph pub["Public subnets"]
      alb["Application Load Balancer"]
      nat["NAT Gateway"]
    end
    subgraph app["Private application subnets - ECS Fargate"]
      api["API service tasks - port 3000"]
      game["Game service tasks - port 3001"]
    end
    subgraph data["Private database subnets"]
      rds[("RDS PostgreSQL")]
      redis[("ElastiCache Redis")]
    end
  end

  ecr["ECR repositories"]
  sm["Secrets Manager"]
  cw["CloudWatch logs, metrics, alarms"]

  user --> r53
  r53 --> cf
  cf -->|"default: static files"| s3
  cf -->|"/api/*"| alb
  cf -->|"/socket.io/* (WebSocket)"| alb
  alb -->|"API target group"| api
  alb -->|"Game target group"| game
  api --> rds
  api --> redis
  game --> rds
  game --> redis
  api -.->|"outbound only"| nat
  game -.->|"outbound only"| nat
  nat -.-> ecr
  nat -.-> sm
  nat -.-> cw
```

Details for every box are in `06-aws-infrastructure-design.md`.

## 6. Delivery pipeline view

```mermaid
flowchart LR
  dev["git push"] --> co["Checkout"]
  co --> inst["Install deps"]
  inst --> test["Unit tests"]
  test --> sonar["SonarQube + quality gate"]
  sonar --> dep["Dependency scan"]
  dep --> build["Docker build x3"]
  build --> trivy["Trivy image scan"]
  trivy --> push["Tag with commit SHA, push to ECR"]
  push --> ddev["Deploy to dev ECS"]
  ddev --> vdev["Verify health"]
  vdev --> gate{"Manual approval"}
  gate -->|"approved"| dprod["Deploy to prod ECS"]
  dprod --> vprod["Verify health"]
  vprod --> note["Notify"]
  gate -->|"rejected"| note
```

Jenkins runs on an EC2 instance with an IAM instance profile, so the pipeline gets short-lived AWS credentials from the instance role. No access keys exist anywhere in Jenkins or in Git.

## 7. Decisions that shape everything else

Full reasoning is in `docs/adr/`. The short version:

| ADR | Decision | Why it matters to you as the operator |
|-----|----------|----------------------------------------|
| 0001 | Monorepo with npm workspaces | One clone, one pipeline, one commit SHA tags all three images |
| 0002 | API and game are separate services and separate images | They scale and deploy on different signals: API on CPU, game on active rooms |
| 0003 | Authoritative server, clients send inputs only | Cheating by editing the client does nothing; also dictates CPU sizing of game tasks |
| 0004 | A room lives in exactly one game task; other tasks relay through Redis | Lets the game service run more than one task behind a plain ALB |
| 0005 | WebSocket-only transport, no long-polling fallback | No sticky sessions needed on the load balancer |
| 0006 | CloudFront in front of both S3 and the ALB | One domain, HTTPS without owning a domain, no CORS |
| 0007 | Terraform state in S3 with native lockfile locking | No DynamoDB table to manage |
| 0008 | Schema migrations run as a one-off ECS task from the pipeline | Migrations are versioned, repeatable, and never run from a laptop against prod |
| 0010 | (Superseded in Phase 5) The game server stored results through an internal API endpoint | Phase 4 bridge only; the game server now writes to PostgreSQL itself |
| 0011 | Terraform owns the infrastructure, the pipeline owns the running image; deploy settings live in SSM | `terraform apply` never rolls back a deployment, and Jenkins needs no environment IDs |
| 0012 | Prod promotes tested images and deploys blue-green with CodeDeploy; dev stays rolling | No untested artefact in prod; live matches survive game deployments; instant switch back |
| 0013 | `data_store = ec2` runs PostgreSQL and Redis on one EC2 for accounts without RDS/ElastiCache; every deploy backs up the database before migrating | Learner accounts can complete the project; a bad migration can be undone |
| 0009 | (Superseded by 0014) Two games (battle, race) on one platform | The race was removed; one game is made properly good instead |
| 0014 | One game: the tank battle | Race simulation, scene, events and types removed; the `game` field stays for a future mode |

## 8. Failure behaviour (what happens when things break)

| Failure | Effect | Designed response |
|---------|--------|-------------------|
| One API task dies | None visible | ALB health check removes it; ECS replaces it |
| One game task dies | Matches on that task end abruptly | Clients show "connection lost", return to dashboard; other rooms unaffected. Results of the lost match are not saved |
| Redis unavailable | Rooms cannot be created or joined; rate limiting falls back to a per-task in-memory limiter; the leaderboard is read from PostgreSQL; running matches continue for players connected to the owning task | `/ready` fails on both services, alarm fires; match results still go to PostgreSQL |
| PostgreSQL unavailable | Login, history, leaderboard fail; running matches continue | Each match result is retried 4 times with backoff, then written to the log in full for replay. A retry of a write that had in fact committed stores nothing twice (the match id is the primary key) |
| Bad release | Tasks fail health checks | ECS deployment circuit breaker rolls back automatically; blue-green rolls back by re-pointing the listener |
| Deploying the game service | Live matches would be cut by a rolling replace | SIGTERM handler drains: announce, finish or end matches early, persist, exit. Blue-green keeps old tasks alive until matches end (Phase 10) |

The last row is the hardest operational problem in this project and the best one to learn from: stateless services are easy to roll, stateful ones are not.
