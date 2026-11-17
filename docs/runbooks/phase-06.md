# Phase 6 Runbook - Local Docker Deployment

## 1. Objective

Package the three parts of Neon Arena as production images and run the whole platform with one command. These are the exact images ECS runs in Phase 8: same build, same users, same health checks, `NODE_ENV=production`.

## 2. Architecture

```mermaid
flowchart LR
  browser["Browser :8080"] --> web["web (Nginx, non-root)"]
  web -->|"/api/*"| api["api :3000"]
  web -->|"/socket.io/* (WebSocket)"| game["game :3001"]
  migrate["migrate (runs once)"] --> pg
  api --> pg[("postgres")]
  api --> rd[("redis")]
  game --> pg
  game --> rd
```

Start order, enforced by health checks: postgres and redis healthy, then `migrate` must exit 0, then api and game must be healthy, then web starts. Only port 8080 is published; the databases are on the private `backend` network.

## 3. What was added

| File | Purpose |
|------|---------|
| `services/api/Dockerfile` | build, prod-deps and runtime stages; runs as `node`; contains the migrations and the RDS CA bundle |
| `services/game/Dockerfile` | same pattern for the game server |
| `apps/web/Dockerfile` | Vite build, then `nginx-unprivileged` (user 101, port 8080) |
| `docker/nginx/default.conf` | the CloudFront behaviours in Nginx form: `/api`, `/socket.io` with WebSocket upgrade, SPA fallback, cache headers |
| `.dockerignore` | keeps `node_modules`, `.env` files, docs and infra out of the build context |
| `docker-compose.yml` | the full stack with a one-shot migration job and health-gated start order |

Why three stages: the `build` stage has TypeScript, esbuild and test tools; the runtime image gets only production dependencies and the bundle. That means a smaller image, fewer packages for Trivy to flag, and nothing to compile at run time.

## 4. Commands

```powershell
cd "$HOME\Desktop\neon-arena"
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Open `.env` and set `JWT_ACCESS_SECRET` to the value printed, and `POSTGRES_PASSWORD` to anything. Then:

```powershell
docker compose up --build -d
docker compose ps
```

Expected: `migrate` exited (0), `api`, `game` and `web` `Up (healthy)`, `postgres` and `redis` `Up (healthy)`. Open http://localhost:8080 and play with two windows, as in Phase 5.

Look around:

```powershell
docker compose logs -f api game
docker image ls neon-arena/*
docker compose exec api id
docker history neon-arena/api:local
```

`id` shows `uid=1000(node)`: the service is not root. `docker image ls` shows the size of each image.

Stop, keeping data: `docker compose down`. Delete the data too: `docker compose down -v`.

## 5. Experiments

1. Break a health check: `docker compose stop redis`. In 30 seconds `docker compose ps` shows the game unhealthy; start Redis again and watch it recover.
2. Prove data survives: play a match, `docker compose down`, `docker compose up -d`, check Match history.
3. Rebuild after a code change and notice that only the layers after `COPY` rebuild: the `npm ci` layer is reused.

## 6. Common errors

| Symptom | Fix |
|---------|-----|
| `required variable JWT_ACCESS_SECRET is missing a value` | Create `.env` from `.env.example` and set it |
| api exits with `JWT_ACCESS_SECRET: must be at least 32 characters` | Use the generated 96-character value, not the placeholder |
| `migrate` exits 1 with `password authentication failed` | The volume was created with another password: `docker compose down -v`, then up |
| Port 8080 already in use | Change `"8080:8080"` to `"8081:8080"` in `docker-compose.yml` |
| Login works but you are logged out on refresh | Use `http://localhost:8080`, not your PC's IP address: the session cookie is `Secure`, which browsers allow over plain HTTP only on localhost |
