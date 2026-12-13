# 04 - REST API Contract

Base path: `/api/v1`. JSON in, JSON out. All timestamps are ISO 8601 UTC.

## 1. Conventions

Authentication: `Authorization: Bearer <accessToken>` on every endpoint marked Auth.

Error shape, used by every endpoint:

```json
{
  "error": {
    "code": "ROOM_FULL",
    "message": "This room already has 8 players.",
    "requestId": "b1c7e0a2-5c1e-4d4f-9a55-0f6d2f1f7f10",
    "details": []
  }
}
```

`details` carries field-level validation errors when `code` is `VALIDATION_ERROR`: one entry per invalid field, the first problem found for it. `requestId` is also returned in the `X-Request-Id` header and written on every log line for that request, which is how you find a failing request in CloudWatch.

| HTTP status | Used for |
|-------------|----------|
| 200 / 201 / 204 | Success |
| 400 | Validation failed |
| 401 | Missing, invalid or expired token |
| 403 | Authenticated but not allowed |
| 404 | Resource not found |
| 413 | Request body larger than 16 kB |
| 409 | Conflict (username taken, room not joinable) |
| 429 | Rate limit exceeded, with `Retry-After` |
| 500 | Unhandled error (message is generic; detail is in the logs only) |

## 2. Tokens

| Token | Format | Lifetime | Where it lives | Used for |
|-------|--------|----------|----------------|----------|
| Access token | JWT, HS256 | 15 minutes | Browser memory only | REST calls, socket handshake |
| Refresh token | Opaque random 256-bit | 7 days, rotated on every use | httpOnly, Secure, SameSite=Strict cookie, path `/api/v1/auth` | Getting a new access token |
| Room ticket | JWT, HS256 | 60 seconds | Passed once in `room:join` | Proving the API admitted this user to this room |

Access token claims: `sub` (user ID), `username`, `iat`, `exp`, `typ: "access"`.
Room ticket claims: `sub`, `room` (code), `game`, `host` (boolean), `max` (room size), `name`, `color`, `exp`, `typ: "room"`. The ticket carries everything the game server needs to seat the player, so the game server never reads the API's storage.

The `typ` claim stops one kind of token being replayed as another.

## 3. Endpoints

### Auth

| Method | Path | Auth | Body | Success |
|--------|------|------|------|---------|
| POST | `/auth/register` | No | username, email, password | 201: user, accessToken; sets refresh cookie |
| POST | `/auth/login` | No | identifier (email or username), password | 200: user, accessToken; sets refresh cookie |
| POST | `/auth/refresh` | Cookie | - | 200: accessToken; rotates refresh cookie |
| POST | `/auth/logout` | Cookie | - | 204; revokes the refresh token, clears cookie |

Validation: username 3 to 20 chars `[A-Za-z0-9_]`; password 10 to 128 chars; email must parse. Login failures always return the same 401 message whether the user exists or not.

Register example:

```
POST /api/v1/auth/register
Content-Type: application/json

{ "username": "vex", "email": "vex@example.com", "password": "correct-horse-battery" }
```

```json
{
  "user": { "id": "6f0c...", "username": "vex", "displayName": "vex", "avatarColor": "#22d3ee" },
  "accessToken": "eyJhbGciOi..."
}
```

### Users, profile, statistics

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/users/me` | Yes | Own profile including email |
| PATCH | `/users/me` | Yes | Update displayName, avatarColor |
| GET | `/users/:id` | No | Public profile (no email) |
| GET | `/users/:id/stats` | No | matchesPlayed, wins, eliminations, deaths, totalScore, winRate, kdRatio, rank |

### Match history

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/matches?limit=20&cursor=...` | Yes | The caller's matches, newest first, cursor-paginated |
| GET | `/matches/:id` | Yes | One match with every player's result |

Every match carries `game`, which is `battle` for every match played now (a database from the earlier two-game version may still hold `race` rows, kept readable in history per ADR 0014). Each player result has eliminations, deaths, score and placement.

### Leaderboard

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/leaderboard?limit=50&offset=0` | No | Global ranking by total score; limit max 100 |

Served from the Redis sorted set, with usernames filled in from PostgreSQL. If the sorted set is missing it is rebuilt from `player_stats` first.

### Rooms

| Method | Path | Auth | Body | Success |
|--------|------|------|------|---------|
| POST | `/rooms` | Yes | game (`battle`, the only value accepted; anything else is a validation error), maxPlayers (2 to 8, default 8) | 201: code, game, maxPlayers, isHost, roomTicket |
| POST | `/rooms/:code/join` | Yes | - | 200: code, game, maxPlayers, isHost, roomTicket |
| GET | `/rooms/:code` | Yes | - | 200: code, game, status, playerCount, maxPlayers, hostId |

Join errors: `ROOM_NOT_FOUND` (404), `ROOM_FULL` (409), `ROOM_IN_PROGRESS` (409).

### Operations

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/health` | No | Liveness: process is up. Used by the ALB target group and the container health check |
| GET | `/ready` | No | Readiness: PostgreSQL and Redis reachable. Used by deployment verification |
| GET | `/metrics` | Network-restricted | Prometheus metrics. Not routed through the ALB |

`/health`, `/ready` and `/metrics` live at the service root, not under `/api/v1`. The game service exposes the same three on port 3001.

Why two health endpoints: if the load balancer health check depended on the database, one slow database minute would mark every task unhealthy and ECS would start killing healthy containers, turning a slowdown into an outage. Liveness stays cheap; readiness is checked by humans and pipelines.

## 4. No internal endpoints

The API has no service-to-service endpoint. The game server stores finished games in PostgreSQL itself (since Phase 5), and the two services coordinate only through Redis keys (docs/03, section 2). The Phase 4 bridge `POST /internal/matches` and its shared token were removed (ADR 0010).

## 5. Rate limits

| Scope | Limit | Key |
|-------|-------|-----|
| `/auth/login`, `/auth/register` | 10 per minute | IP |
| `/auth/refresh` | 30 per minute | IP |
| Everything else | 120 per minute | User ID, or IP when anonymous |

The counters live in Redis (`rl:{scope}:{id}`), so the limit is per client across every API task: with three tasks and in-memory counters, "10 logins a minute" would really be 30. If Redis is unreachable each task falls back to its own in-memory counter rather than refusing requests.

Behind CloudFront and the ALB the client IP comes from `X-Forwarded-For`; Express is configured with the correct `trust proxy` hop count so the limiter does not rate-limit the load balancer itself. This is a classic production bug and is covered in Phase 3.
