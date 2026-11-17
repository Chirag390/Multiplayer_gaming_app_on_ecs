# Phase 5 Runbook - PostgreSQL and Redis

## 1. Objective

Give the platform real storage. Until now every account, session and match lived in the API's memory and vanished on restart. From this phase:

- PostgreSQL holds what must survive: accounts, refresh tokens, matches, per-player results, lifetime statistics.
- Redis holds what is only true right now: rooms, which game process runs each room, rate-limit counters, a cached leaderboard.
- The game server writes each finished game to PostgreSQL itself, in one transaction. The Phase 4 bridge (`POST /internal/matches` and `INTERNAL_API_TOKEN`) is deleted.
- More than one game server can run at once, and players of one room can be connected to different ones (ADR 0004). That is what lets the game service scale to several ECS tasks in Phase 8.

At the end of this phase you can stop and start any service without losing data, and play one room with its two players on two different game processes.

## 2. Architecture

```mermaid
flowchart LR
  subgraph browsers["Browsers"]
    a["Player A"]
    b["Player B"]
  end
  api["API :3000"]
  subgraph games["Game service (1..n processes)"]
    ga["game-a :3001<br/>owns room XPMNCQ"]
    gb["game-b :3002"]
  end
  pg[("PostgreSQL<br/>users, refresh_tokens,<br/>matches, match_players,<br/>player_stats")]
  rd[("Redis<br/>room:*, game:instance:*,<br/>rl:*, leaderboard:*,<br/>relay + adapter channels")]

  a -->|"REST"| api
  b -->|"REST"| api
  a -->|"WebSocket"| ga
  b -->|"WebSocket"| gb
  api -->|"accounts, history, leaderboard"| pg
  api -->|"create room, join, rate limits, cache"| rd
  gb -->|"relay B's events to the owner"| rd
  rd -->|"commands"| ga
  ga -->|"broadcast via adapter"| rd
  rd -->|"deliver to B"| gb
  ga -->|"finished game, one transaction"| pg
```

What happens in one game, step by step:

```mermaid
sequenceDiagram
  participant A as Player A (on game-a)
  participant B as Player B (on game-b)
  participant API as API
  participant R as Redis
  participant GA as game-a
  participant GB as game-b
  participant P as PostgreSQL

  A->>API: POST /rooms
  API->>R: create room:{code} (Lua: only if free), seat A
  API-->>A: room ticket
  A->>GA: room:join(ticket)
  GA->>R: claim owner = game-a
  B->>API: POST /rooms/{code}/join
  API->>R: room exists, not playing, not full? seat B
  API-->>B: room ticket
  B->>GB: room:join(ticket)
  GB->>R: who owns {code}? game-a
  GB->>R: publish join to game:relay:game-a
  R->>GA: join
  GA-->>GB: answer (via Redis)
  A->>GA: match:start
  GA->>R: status = playing
  loop 30 ticks per second
    B->>GB: player:input
    GB->>GA: relayed input (Redis)
    GA->>A: snapshot
    GA->>B: snapshot (adapter via Redis)
  end
  GA->>P: BEGIN, matches, match_players, player_stats, COMMIT
  GA->>R: status = ended, leaderboard version + 1
```

### Decisions in this phase

| Decision | Choice | Why |
|----------|--------|-----|
| Where the match is written | The game server, directly | It refereed the game; no other service should be able to submit a result. Removes the only service-to-service call (ADR 0010 superseded) |
| How the match is written | One transaction, shared `recordMatch()` | A crash half-way leaves nothing behind. A leaderboard win for a match that was never stored would be wrong forever |
| Match primary key | The game server's match id | A retried write of a match that had in fact committed is stored once (idempotency) |
| Statistics update | `INSERT ... ON CONFLICT DO UPDATE SET wins = player_stats.wins + EXCLUDED.wins` | The addition happens inside PostgreSQL, so two games ending at once cannot lose an update |
| History pagination | Keyset on `(ended_at, id)` | Same cost on every page; no repeated rows when new matches arrive |
| Migrations | Plain SQL, own 60-line runner, forward-only | Nothing hidden; safe to run twice or from two places (advisory lock) |
| Rooms | Redis hash + set, 2 hour expiry, created by a Lua script | Abandoned rooms clean themselves up; two API tasks cannot create the same code |
| Rate limiting | Counters in Redis, in-memory fallback | The limit is per client across all API tasks; a Redis outage does not take the API down with it |
| Leaderboard | Cached pages keyed by a version number | One increment invalidates every cached page; no cache-invalidation bookkeeping |
| Several game processes | Owner per room + relay over pub/sub + Socket.IO Redis adapter | Scales behind a plain load balancer with no sticky routing |
| Same code with one process | `localCluster()` behind the same `Cluster` interface | Tests, development and production run one code path |

## 3. What was added and changed

```
neon-arena/
├── docker-compose.dev.yml               NEW: PostgreSQL 16 and Redis 7 for local development
├── docker/postgres/01-test-database.sql NEW: creates neon_arena_test on first start
├── db/migrations/
│   ├── 0001_initial.sql                 NEW: the whole schema
│   └── README.md                        how migrations work and the rules for adding one
├── packages/shared/src/
│   ├── matchStore.ts                    NEW: recordMatch(), the one way a match is written
│   └── redisKeys.ts                     NEW: every Redis key both services use
├── services/api/src/
│   ├── index.ts                         picks PostgreSQL+Redis or memory (DATA_STORE)
│   ├── config.ts                        DATA_STORE, DATABASE_URL, REDIS_URL; INTERNAL_API_TOKEN gone
│   ├── db.ts                            NEW: pool, Redis client, inTransaction()
│   ├── migrate.ts                       NEW: migration runner (also dist/migrate.js)
│   ├── limiters.ts                      NEW: rate limits counted in Redis
│   ├── repos/postgres.ts                NEW: users, tokens, matches, leaderboard in SQL
│   ├── repos/redisRooms.ts              NEW: rooms in Redis
│   ├── routes/internal.ts               DELETED
│   └── test/repos.test.ts               NEW: one contract, run against memory and PostgreSQL
├── services/game/src/
│   ├── cluster.ts                       NEW: room ownership, relay, room status in Redis
│   ├── server.ts                        events now run on the room's owner
│   ├── results.ts                       writes to PostgreSQL (was: HTTP to the API)
│   ├── db.ts                            NEW: pool and Redis connections
│   ├── test/cluster.test.ts             NEW: two servers, one room
│   └── test/results.test.ts             NEW: the transaction, including a failure
└── apps/web/vite.config.ts              DEV_GAME_TARGET: a second dev server can use a second game process
```

## 4. Important code, and what to read in it

| File | What to look for |
|------|------------------|
| `db/migrations/0001_initial.sql` | `citext` for case-insensitive usernames, the CHECK constraints, which foreign keys cascade and which set null, and why each index exists |
| `packages/shared/src/matchStore.ts` | The three statements of a stored match, `ON CONFLICT (id) DO NOTHING` for idempotency, and the upsert that adds to totals |
| `services/api/src/migrate.ts` | Advisory lock, one transaction per file, `schema_migrations` |
| `services/api/src/repos/postgres.ts` | Parameters everywhere (`$1`), never string concatenation: that is what makes SQL injection impossible. Unique violation `23505` turned into a domain error. The keyset cursor. The leaderboard cache wrapper |
| `services/api/src/repos/redisRooms.ts` | Two Lua scripts that make "create if free" and "join if it still exists" atomic |
| `services/api/src/db.ts` | Why the pool has a `max`, and the `error` handler that keeps a dropped idle connection from crashing the process |
| `services/game/src/cluster.ts` | The ownership script with the heartbeat check, request/reply over pub/sub with a timeout, and `localCluster()` |
| `services/game/src/server.ts` | The two halves: the owner side works with user and socket ids; the socket side validates, then hands events to the owner |
| `services/api/src/test/repos.test.ts` | `describe.each` over two implementations: the same expectations for memory and PostgreSQL |

## 5. Commands

All commands are PowerShell, from the repository folder.

### 5.1 Prerequisites

Docker Desktop must be running (the whale icon in the taskbar is steady, not animating).

```powershell
cd "$HOME\Desktop\neon-arena"
docker version
docker compose version
```

Expected: a Client and a Server section, and Compose v2.17 or newer. If `Server` shows an error, start Docker Desktop and wait for it.

Pull the new packages (pg, ioredis, the Socket.IO Redis adapter):

```powershell
npm install
```

If you created `services\api\.env` or `services\game\.env` in earlier phases, open them and delete the lines `INTERNAL_API_TOKEN` and `API_INTERNAL_URL`. They are no longer read (leaving them does no harm, but they mislead the next reader).

### 5.2 Start the databases

```powershell
npm run db:up
```

Expected, after images download the first time:

```
 ✔ Network neon-arena-dev_default       Created
 ✔ Volume "neon-arena-dev_postgres-data" Created
 ✔ Container neon-arena-dev-redis-1     Healthy
 ✔ Container neon-arena-dev-postgres-1  Healthy
```

`--wait` (inside the script) returns only when both health checks pass. Check them any time:

```powershell
docker compose -f docker-compose.dev.yml ps
```

Expected: both services `Up ... (healthy)`, ports `127.0.0.1:5432->5432/tcp` and `127.0.0.1:6379->6379/tcp`. The ports are bound to 127.0.0.1, so nothing else on your network can reach them.

### 5.3 Create the schema

```powershell
npm run migrate
npm run migrate
```

Expected: first `applied 0001_initial.sql`, then `database is up to date (1 migration already applied)`. Running it twice and seeing nothing happen the second time is the point: the pipeline will run it on every deployment.

Look at what it created:

```powershell
docker compose -f docker-compose.dev.yml exec postgres psql -U neon -d neon_arena -c "\dt"
```

Expected: `match_players`, `matches`, `player_stats`, `refresh_tokens`, `schema_migrations`, `users`.

### 5.4 Run the tests, including the database tests

```powershell
npm test
npm run test:pg
```

Expected: `npm test` passes 124 tests with no database (web 19, shared 33, api 58, game 14). `npm run test:pg` passes api 69 and game 19 against `neon_arena_test` and Redis databases 14 and 15. The test database is emptied before every test; your development data in `neon_arena` is never touched.

### 5.5 Start everything

Three windows, as in Phase 4.

Window 1, the API:

```powershell
cd "$HOME\Desktop\neon-arena"
npm run dev:api
```

Expected:

```
INFO: database schema found
    latestMigration: "0001_initial.sql"
INFO: api listening
    port: 3000
WARN: JWT_ACCESS_SECRET is not set: using the built-in development value
INFO: using PostgreSQL and Redis
    database: "postgres://neon:***@localhost:5432/neon_arena"
```

The password is masked in the log on purpose.

Window 2, the game server:

```powershell
cd "$HOME\Desktop\neon-arena"
npm run dev:game
```

Expected: `joined the game cluster  instanceId: "<your-pc-name>-a1b2c3"`, then `game server listening  port: 3001`.

Window 3, the web app:

```powershell
cd "$HOME\Desktop\neon-arena"
Set-Content apps\web\.env.local "VITE_USE_MOCK_API=false"
npm run dev
```

Verify from a fourth window:

```powershell
Invoke-RestMethod http://localhost:3000/ready | ConvertTo-Json
Invoke-RestMethod http://localhost:3001/ready | ConvertTo-Json
```

Expected: both `"status": "ready"`, each listing `postgres` and `redis` with `"ok": true`. The game server also reports its `instance` name.

### 5.6 Play, then prove the data survives

1. Normal window: http://localhost:5173, register `alice`, create a Battle room.
2. Private window: register `bob`, join with the code. Play the match to the end.
3. Stop the API (Ctrl+C in window 1) and start it again with `npm run dev:api`.
4. In either browser window, open Match history. You are still signed in (the refresh token is in PostgreSQL now) and the match is there. In Phase 4 the same restart logged everyone out and emptied the history.

Look at the rows the game server wrote:

```powershell
docker compose -f docker-compose.dev.yml exec postgres psql -U neon -d neon_arena -c "SELECT game, room_code, ended_reason, player_count FROM matches;" -c "SELECT u.display_name, s.matches_played, s.wins, s.total_score FROM player_stats s JOIN users u ON u.id = s.user_id ORDER BY s.total_score DESC;"
```

And what is in Redis:

```powershell
docker compose -f docker-compose.dev.yml exec redis redis-cli --scan
docker compose -f docker-compose.dev.yml exec redis redis-cli HGETALL room:<CODE>
docker compose -f docker-compose.dev.yml exec redis redis-cli TTL room:<CODE>
```

Expected: `room:<CODE>` with `status ended`, a TTL counting down from 7200, `game:instance:<name>`, `leaderboard:version`, and `rl:...` counters.

### 5.7 One room on two game processes

This is the Phase 5 exit test. You will run a second game server and a second web dev server that talks to it, so alice and bob are connected to different processes.

Stop the game server in window 2, then start it with a name:

```powershell
$env:INSTANCE_ID = "game-a"; npm run dev:game
```

Window 4, a second game server on port 3002:

```powershell
cd "$HOME\Desktop\neon-arena"
$env:INSTANCE_ID = "game-b"; $env:GAME_PORT = "3002"; npm run dev:game
```

Window 5, a second web dev server that forwards WebSocket traffic to game-b:

```powershell
cd "$HOME\Desktop\neon-arena"
$env:DEV_GAME_TARGET = "http://localhost:3002"; npm run dev -- --port 5174
```

Then:

1. Normal window, http://localhost:5173 (connects to game-a): alice creates a Battle room.
2. Private window, http://localhost:5174 (connects to game-b): bob joins with the code.
3. Both lobbies show both players. Start, and move both players. Each sees the other move smoothly.
4. Watch the logs: only game-a logs `match started`, `match ended` and `match result stored`. game-b runs nothing; it relays bob's inputs to game-a and passes game-a's snapshots to bob.
5. Check ownership: `docker compose -f docker-compose.dev.yml exec redis redis-cli HGET room:<CODE> owner` answers `game-a`.

Environment variables set with `$env:` last until that PowerShell window is closed. They take precedence over the `.env` files.

### 5.8 Stopping

Ctrl+C in each window. Then:

```powershell
npm run db:down
```

Data stays in the `neon-arena-dev_postgres-data` volume and is there next time. To delete all local data and start over: `docker compose -f docker-compose.dev.yml down -v`.

## 6. Experiments worth doing

1. Kill a game mid-match. In 5.7, press Ctrl+C in game-a's window during a match. Both players get "The game server is restarting", the match is stored with `ended_reason = server_shutdown`, and `room:<CODE>` loses its `owner`. Create a new room: game-b can now own it.
2. Take Redis away. `docker compose -f docker-compose.dev.yml stop redis`. `/ready` on both services turns 503. Login still works (rate limiting falls back to memory, and logs `redis connection problem`); creating a room fails. `docker compose -f docker-compose.dev.yml start redis` and everything recovers without restarting a service. That is the "Redis is disposable" property from docs/03.
3. Watch Redis live. `docker compose -f docker-compose.dev.yml exec redis redis-cli MONITOR` during a two-process game. You will see `PUBLISH game:relay:game-a` for every one of bob's inputs and the adapter's publishes for every snapshot. Ctrl+C to stop. This is the traffic that makes Redis latency part of game latency in AWS.
4. Read a query plan. `docker compose -f docker-compose.dev.yml exec postgres psql -U neon -d neon_arena -c "EXPLAIN ANALYZE SELECT * FROM match_players WHERE user_id = (SELECT id FROM users LIMIT 1);"` With only a few rows PostgreSQL may choose a sequential scan anyway; that is correct for tiny tables.
5. Try SQL injection. Register with the username `x'; DROP TABLE users; --`. Validation refuses it, and even if it did not, the value goes in as a parameter (`$1`) and is stored as text. The table is still there.

## 7. Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| API logs `could not reach PostgreSQL at start-up`, `/ready` shows postgres not ok | Docker Desktop not running, or the databases not started | Start Docker Desktop, `npm run db:up`. The API recovers by itself once PostgreSQL is reachable |
| API logs `the database has no tables yet` | Migrations not applied | `npm run migrate` |
| Game server exits with `could not connect to Redis or PostgreSQL` | The game server needs Redis to share rooms, so it refuses to start without it | `npm run db:up`, then start it again |
| `db:up` fails: `Bind for 127.0.0.1:5432 failed: port is already allocated` | A PostgreSQL installed directly on Windows is using 5432 | Stop it (Services, `postgresql-x64-...`), or change the mapping to `127.0.0.1:5433:5432` and set `DATABASE_URL=postgres://neon:neon-local-only@localhost:5433/neon_arena` in both services' `.env` |
| `password authentication failed for user "neon"` | The volume was created earlier with different credentials | `docker compose -f docker-compose.dev.yml down -v`, then `npm run db:up` and `npm run migrate` |
| `test:pg` fails with `database "neon_arena_test" does not exist` | The volume existed before the init script was added | `docker compose -f docker-compose.dev.yml exec postgres createdb -U neon neon_arena_test` |
| Joining fails with "That room is not reachable right now" | The process that owned the room stopped within the last 15 seconds | Wait 15 seconds or create a new room. Moving live rooms between processes is out of scope (ADR 0004) |
| Room created, but joining says the game already started | The room is in `countdown` or `playing`: the game server keeps the status current in Redis | Wait for the results screen; a rematch lobby accepts new players |
| You want to work on the UI with no Docker at all | - | Set `DATA_STORE=memory` in `services\api\.env` and `services\game\.env`. Everything works in one process each, nothing is stored, results are only logged |

## 8. Known limits of this phase (by design)

- If a game process dies, its rooms die with it (ADR 0004). Phase 10's blue-green deployment avoids killing processes with live games.
- The Redis ownership script assumes ElastiCache with cluster mode disabled (docs/06). That is the right size for this game.
- `rankOf` computes a window function over all players. Fine for thousands of players; at millions it becomes a materialised view or a Redis sorted set.
- The services and databases run separately here. Phase 6 runs everything in Compose with one command.

## 9. Exit checklist

- [ ] `npm run db:up` shows both containers healthy.
- [ ] `npm run migrate` applies `0001_initial.sql`; a second run changes nothing.
- [ ] `npm test` and `npm run test:pg` pass.
- [ ] `/ready` on both services lists postgres and redis as ok.
- [ ] A finished match appears in `psql`, in Match history, and on the leaderboard.
- [ ] After restarting the API you are still signed in and the history is unchanged.
- [ ] One room played with alice on game-a and bob on game-b; only game-a stored the result.
- [ ] `services/api/src/routes/internal.ts` is gone and nothing mentions `INTERNAL_API_TOKEN` outside the Phase 4 records.

When every box is ticked, Phase 5 is complete.
