# docker

Files that Docker Compose mounts into containers.

| Path | Used by | Purpose |
|------|---------|---------|
| `postgres/01-test-database.sql` | `docker-compose.dev.yml` (Phase 5) | Creates `neon_arena_test` the first time the PostgreSQL volume is created |
| `nginx/default.conf` | the web image (`apps/web/Dockerfile`) | Serves the site and forwards `/api` and `/socket.io`, the way CloudFront does in AWS |

The Dockerfiles live next to the code they build: `services/api/Dockerfile`, `services/game/Dockerfile`, `apps/web/Dockerfile`. All build from the repository root.
