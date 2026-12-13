# 03 - Data Model

PostgreSQL holds everything that must survive a restart. Redis holds everything that is only true right now.

## 1. PostgreSQL

```mermaid
erDiagram
  users ||--|| player_stats : has
  users ||--o{ refresh_tokens : owns
  users ||--o{ match_players : plays
  matches ||--|{ match_players : includes
  users ||--o{ matches : wins
```

### users

| Column | Type | Constraints |
|--------|------|-------------|
| id | uuid | primary key, default gen_random_uuid() |
| username | citext | unique, 3 to 20 chars, letters digits underscore |
| email | citext | unique |
| password_hash | text | argon2id hash, never returned by any endpoint |
| display_name | text | defaults to username |
| avatar_color | text | hex color, default '#3df0ff' |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now() |

### player_stats (one row per player, created by their first stored match)

| Column | Type | Notes |
|--------|------|-------|
| user_id | uuid | primary key, references users(id) on delete cascade |
| matches_played | integer | default 0 |
| wins | integer | default 0 |
| eliminations | integer | default 0 |
| deaths | integer | default 0 |
| total_score | bigint | default 0, leaderboard sort key |
| updated_at | timestamptz | |

### matches

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | primary key: the game server's own match id, so a retried write is stored once |
| game | text | 'battle' for every new row. The check still allows 'race' so old rows stay readable; the race game itself was removed (ADR 0014) |
| room_code | text | 6 chars |
| started_at | timestamptz | |
| ended_at | timestamptz | |
| duration_seconds | integer | |
| winner_user_id | uuid | references users(id), null if nobody scored |
| ended_reason | text | 'timer' (battle clock), 'server_shutdown', 'abandoned'. 'finished' belonged to the removed race game |
| player_count | integer | |

### match_players

| Column | Type | Notes |
|--------|------|-------|
| match_id | uuid | references matches(id) on delete cascade |
| user_id | uuid | references users(id) on delete cascade |
| display_name | text | the name as it was when the game was played |
| avatar_color | text | likewise |
| eliminations | integer | |
| deaths | integer | |
| score | integer | |
| placement | integer | 1 = winner |
| finish_time_ms | integer | Kept from the removed race game; always null for new rows (ADR 0014) |
| best_lap_ms | integer | Kept from the removed race game; always null for new rows (ADR 0014) |
| | | primary key (match_id, user_id) |

### refresh_tokens

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | primary key, also the token's identifier |
| user_id | uuid | references users(id) on delete cascade |
| token_hash | text | SHA-256 of the token; the raw token is never stored |
| expires_at | timestamptz | |
| revoked_at | timestamptz | set on logout or rotation |
| user_agent | text | for the "active sessions" view later |
| created_at | timestamptz | |

Indexes:

- `player_stats (total_score desc)` - leaderboard query.
- `match_players (user_id, match_id)` - match history for a player.
- `matches (ended_at desc, id desc)` - recent matches, and the keyset pagination of match history.
- `refresh_tokens (user_id)` and `refresh_tokens (expires_at)` - lookup and cleanup.

Migrations: plain SQL files under `db/migrations/`, applied in file-name order by the project's own runner (`services/api/src/migrate.ts`, about 60 lines, so there is nothing hidden). Each file runs once, in its own transaction, and is recorded in `schema_migrations`. An advisory lock lets two runners start at once safely. Migrations are forward-only: a mistake is fixed by a new migration, never by editing or reversing an applied one (ADR 0008). The only extension needed is `citext`; `gen_random_uuid()` is built into PostgreSQL 13 and later.

Writing a finished match is one transaction (`recordMatch` in `packages/shared/src/matchStore.ts`): insert `matches`, insert all `match_players`, upsert each `player_stats` row with `ON CONFLICT ... DO UPDATE SET wins = player_stats.wins + EXCLUDED.wins`. Either the whole match is recorded or none of it, and the additions happen inside PostgreSQL, so two games ending at the same moment cannot lose an update. The game server is the only writer; the API only reads matches.

History pages use keyset pagination: the cursor is the `(ended_at, id)` of the last row shown, and the next page is everything older than that. It costs the same on page 500 as on page 1, unlike `OFFSET`.

## 2. Redis

All key names are defined once, in `packages/shared/src/redisKeys.ts`, because two services read and write the same keys.

| Key | Type | Value | TTL | Written by |
|-----|------|-------|-----|------------|
| `room:{code}` | hash | game, hostId, status, maxPlayers, createdAt, owner | 2 hours after the last join | API (creates it), game (owner, status) |
| `room:{code}:players` | set | user IDs holding a seat | same as the room | API (adds on join), game (removes on leave) |
| `game:instance:{instanceId}` | string | `up`, or `draining` during shutdown | 15 s, refreshed every 5 s | Game |
| `game:relay:{instanceId}` | pub/sub channel | room commands relayed to the instance that owns the room | - | Game |
| `leaderboard:version` | counter | incremented every time a match is stored | none | Game (and the API's match writer) |
| `leaderboard:v{version}:{limit}:{offset}` | string | one cached leaderboard page, as JSON | 30 s | API |
| `rl:{scope}:{id}` | counter | requests in the current minute | 60 s | API rate limiter |
| `neon-arena#*` | pub/sub channels | Socket.IO adapter traffic between game tasks | - | Socket.IO Redis adapter |

Room status values: `lobby`, `countdown`, `playing`, `ended`. The API refuses new players while a room is in `countdown` or `playing`.

Room codes use the alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0, O, 1, I) so they can be read aloud. With 6 characters that is about one billion codes. Creating a room is a Lua script that writes only if the code is free, so a collision is retried, never overwritten.

Room ownership: the first game task to see a room writes its instance id into `owner`. Later joins from any task find it and relay to it. An owner is respected only while its `game:instance` key exists, so a room whose task crashed can be claimed again. An owner whose room empties removes `owner`, so the next game can start on any task (docs/05, section 8).

Leaderboard cache: pages are cached under a key that contains `leaderboard:version`. Storing a match increments the version, which makes every cached page stale at once without finding and deleting them. If Redis is down, the leaderboard is read from PostgreSQL directly.

Redis is treated as disposable and runs with persistence off. If it is wiped: active rooms are lost (players are sent back to the dashboard), the leaderboard is read from PostgreSQL until it is cached again, and rate-limit counters reset. No durable data is lost. That property is what lets dev run a single small cache node.

## 3. What is deliberately not stored

- Per-tick game state. It exists only in the memory of the game task that owns the room.
- Raw refresh tokens or passwords.
- Access tokens. They are verified by signature, not looked up.
