# services/api

The Neon Arena REST API: accounts, sessions, profiles, rooms, match history and the leaderboard. Express 5 and TypeScript. Stateless, so any number of copies can run behind the load balancer. Listens on port 3000 and is deployed as its own ECS service.

The contract it implements is `docs/04-api-contract.md`. How to run and test it: `docs/runbooks/phase-03.md` (the API itself) and `docs/runbooks/phase-05.md` (with PostgreSQL and Redis).

## Commands

Run from the repository root.

| Command | What it does |
|---------|--------------|
| `npm run dev:api` | Start with auto-restart on file changes, reading `services/api/.env` if present |
| `npm test -w @neon-arena/api` | 58 tests against the app with in-memory storage (no port, no database) |
| `npm run test:pg -w @neon-arena/api` | 69 tests: the same ones, plus PostgreSQL-only checks, against `neon_arena_test` and Redis |
| `npm run migrate` | Apply database migrations to `DATABASE_URL` |
| `npm run build:api` | Typecheck, then bundle to `dist/index.js` (the server) and `dist/migrate.js` (the migration task) |
| `npm run start:api` | Run the built bundle, as the container will |

## Layout

```
src/
├── index.ts          Process entry: load config, pick the data store, listen, graceful shutdown
├── db.ts             PostgreSQL pool, Redis client, inTransaction()
├── migrate.ts        Migration runner (also a program: dist/migrate.js)
├── limiters.ts       Rate-limit counters in Redis (or memory in tests)
├── app.ts            Builds the Express app; middleware order is documented here
├── config.ts         Environment variables, validated at start-up
├── logger.ts         pino: JSON logs to stdout
├── metrics.ts        Prometheus registry: request count and latency by route (GET /metrics)
├── errors.ts         AppError and the error constructors
├── http/
│   └── middleware.ts Request ids, authentication, rate limiting, validation, error handler
├── routes/           auth, users, rooms, matches, leaderboard, ops (health/ready)
├── services/
│   ├── passwords.ts  argon2id hashing
│   └── tokens.ts     Access tokens, room tickets, refresh tokens
├── repos/
│   ├── types.ts      Repository interfaces (the data access contract)
│   ├── postgres.ts   Accounts, sessions, matches, leaderboard in PostgreSQL (+ Redis cache)
│   ├── redisRooms.ts Rooms in Redis, with expiry
│   └── memory.ts     In-memory implementations, for DATA_STORE=memory and tests
└── test/             Integration tests and helpers
```

## Configuration

Copy `.env.example` to `.env`. Every variable is described there. The API validates all of them when it starts and exits with a message naming any that are wrong.

| Variable | Default | Notes |
|----------|---------|-------|
| `NODE_ENV` | `development` | `production` turns on secure cookies and refuses development switches |
| `API_PORT` | `3000` | |
| `LOG_LEVEL` | `info` | |
| `JWT_ACCESS_SECRET` | development value | Shared with the game service. Required, 32+ characters, in production. From Secrets Manager in AWS |
| `JWT_ACCESS_TTL` | `15m` | |
| `REFRESH_TOKEN_TTL_DAYS` | `7` | |
| `ROOM_TICKET_TTL_SECONDS` | `60` | |
| `TRUST_PROXY` | `0` | Number of proxies in front of the API. `2` in AWS (CloudFront + ALB) |
| `RATE_LIMIT_AUTH_PER_MIN` | `10` | Login and register, per client address |
| `RATE_LIMIT_API_PER_MIN` | `120` | Everything else, per user or per address |
| `CORS_ORIGIN` | empty | Not needed: the site and the API share one origin |
| `DATA_STORE` | `postgres` | `memory` keeps everything in the process, for frontend work with no database. Refused in production |
| `DATABASE_URL` | `postgres://neon:neon-local-only@localhost:5432/neon_arena` | The local Compose database. From Secrets Manager in AWS; required in production |
| `REDIS_URL` | `redis://localhost:6379` | Required in production |

## Storage

Accounts, refresh tokens, matches and statistics are in PostgreSQL; rooms, rate-limit counters and the leaderboard cache are in Redis. The routes only know the interfaces in `repos/types.ts`, and the same test suite runs against the in-memory and the PostgreSQL implementations (`npm test` and `npm run test:pg`), which is how we know they behave the same.
