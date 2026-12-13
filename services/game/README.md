# services/game

The Neon Arena game server: Socket.IO over WebSocket, running the tank battle simulation as the authority. Listens on port 3001 and is deployed as its own ECS service. Unlike the API it is stateful: a running game lives in the memory of the task that hosts it.

The protocol it implements is `docs/05-realtime-protocol.md`. How to run and test it: `docs/runbooks/phase-04.md` (one process) and `docs/runbooks/phase-05.md` (PostgreSQL, Redis, two processes).

## Commands

Run from the repository root.

| Command | What it does |
|---------|--------------|
| `npm run dev:game` | Start with auto-restart on file changes, reading `services/game/.env` if present |
| `npm test -w @neon-arena/game` | 14 integration tests that connect real sockets to one server |
| `npm run test:pg -w @neon-arena/game` | 19: adds two servers sharing a room through Redis, and result storage in PostgreSQL |
| `npm run build:game` | Typecheck, then bundle to `services/game/dist/index.js` |
| `npm run start:game` | Run the built bundle, as the container will |

## Layout

```
src/
├── index.ts      Process entry: config, Redis and PostgreSQL connections, listen, graceful shutdown
├── server.ts     Handshake authentication, rooms, lobby, the tick loop, snapshots
├── cluster.ts    Room ownership and the relay between game processes (ADR 0004)
├── session.ts    One running game: input queues, snapshots, results
├── tokens.ts     Verifies access tokens and room tickets (it cannot issue them)
├── results.ts    Stores a finished game in PostgreSQL in one transaction, with retries
├── db.ts         PostgreSQL pool and Redis connections
├── config.ts     Environment variables, validated at start-up
├── logger.ts     pino: JSON logs to stdout
├── metrics.ts    Prometheus registry: tick duration, matches, rooms, sockets (GET /metrics)
└── test/         Integration tests and helpers
```

The game rules are not in this service. They are `sim.ts` and `map.ts` in `packages/shared`, the same files the browser uses for prediction.

## Configuration

Copy `.env.example` to `.env`. In development nothing needs setting.

| Variable | Default | Notes |
|----------|---------|-------|
| `GAME_PORT` | `3001` | |
| `JWT_ACCESS_SECRET` | development value | Must equal the API's. Required in production |
| `DATA_STORE` | `postgres` | `memory`: one process, results only logged. Refused in production |
| `DATABASE_URL` | the local Compose database | Where results are stored. Required in production |
| `REDIS_URL` | `redis://localhost:6379` | Rooms, ownership, relay, Socket.IO adapter. Required in production |
| `INSTANCE_ID` | host name + random suffix | This process's name in Redis. Set it only to tell local processes apart |
| `MATCH_DURATION_SECONDS` | `180` | Shorten while developing |
| `MATCH_COUNTDOWN_SECONDS` | `5` | |
| `GAME_TICK_RATE` | `30` | Must equal 30: the browser predicts with the same compiled step |
| `GAME_SNAPSHOT_RATE` | `20` | Snapshots per second, at most the tick rate |

## What it trusts

Only two things from a client: a signed access token at connection, and a signed room ticket at `room:join`. After that a client can send key states, an aim angle and a trigger. Position, hits, health, shields, power-ups, streaks and scores are computed here and nowhere else.
