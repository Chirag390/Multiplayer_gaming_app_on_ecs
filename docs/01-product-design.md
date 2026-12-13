# 01 - Product Design

## 1. What the product is

Neon Arena is a real-time multiplayer top-down 2D tank battle for 2 to 8 players per room. Players create a room, share a 6-character code, and play. The server runs the simulation; browsers send inputs and draw what the server tells them. Practice against bots needs no account.

The platform originally also hosted a circuit race (ADR 0009). It was removed (ADR 0014) so that one game could be made properly good. The `game` field stays on rooms, tickets and stored matches with `battle` as its only value, so a second mode could return without changing the contract.

## 2. Game rules: Battle

| Rule | Value | Notes |
|------|-------|-------|
| Mode | Timed free-for-all | Most eliminations when the timer ends wins |
| Players per room | 2 to 8 | Host can start once 2 players are in |
| Match length | 180 seconds | Configurable: `MATCH_DURATION_SECONDS` |
| Pre-match countdown | 5 seconds | Players are frozen, positions visible |
| Arena | 1600 x 900 world units | Static walls defined in the shared map file |
| Player | Circle, radius 18, speed 220 units/s, 100 HP | |
| Projectile | Radius 4, speed 600 units/s, 25 damage, lives 1.2 s | Destroyed on wall or player hit |
| Fire rate | 1 shot per 250 ms | Enforced on the server |
| Elimination | HP reaches 0 | Killer gets +1 elimination, victim gets +1 death |
| Respawn | 3 seconds after elimination | At the spawn point farthest from living enemies. 1.5 s spawn protection, which ends early if the player fires |
| Score | 100 per elimination | Shown live on the scoreboard |
| Tie-break | Fewer deaths, then whoever reached the score first | |
| Disconnect mid-match | Player removed, stats so far are kept | Rejoin within the same match is out of scope for v1 |
| Rematch | Host presses Rematch on the results screen | Same room code, same players, scores reset |

Controls: WASD or arrow keys to move, mouse to aim, left click or Space to fire. On touch devices: drag on the left half to move, drag on the right half to aim and fire.

## 2b. Power-ups

Four pads sit on the arena map. Each pad always offers the same kind, so players learn the map: the centre bunker guards the spread pad, repair pads sit in the side lanes, shield and rapid fire on the long axis.

| Pad | Effect | Respawn after taken |
|-----|--------|---------------------|
| Repair | Restores 50 HP. Left on the pad by a player already at full health | 10 s |
| Rapid fire | One shot per 120 ms instead of 250 ms, for 8 s | 15 s |
| Shield | Absorbs 50 points of damage, or until 12 s pass | 15 s |
| Spread shot | Every shot fires three shells in a fan, for 8 s | 20 s |

Driving over a ready pad takes it. Firing ends spawn protection. Eliminations build a kill streak, shown on the HUD.

The leaderboard is ranked by lifetime score. A battle scores 100 per elimination.

## 3. Screens

| Screen | Route | Auth | Purpose |
|--------|-------|------|---------|
| Landing | `/` | No | Pitch, animated neon hero, Play / Login buttons |
| Register | `/register` | No | Username, email, password |
| Login | `/login` | No | Email or username + password |
| Dashboard | `/dashboard` | Yes | Player card, quick stats, Create Room / Join Room, recent matches |
| Create room | `/rooms/new` | Yes | Choose max players, creates room and moves to lobby |
| Join room | `/rooms/join` | Yes | Enter the 6-character code |
| Lobby | `/rooms/:code` | Yes | Roster, room code with copy button, host Start button |
| Play | `/rooms/:code/play` | Yes | Phaser canvas. HUD: timer, HP, shield, active power-ups, live scoreboard, elimination feed, kill streaks |
| Practice | `/practice` | No | Full battle against bots, no account needed |
| Results | overlay on Arena | Yes | Winner announcement, final table, Rematch / Leave |
| Leaderboard | `/leaderboard` | No | Global ranking, paginated |
| Match history | `/matches` | Yes | The player's past matches, link to match detail |
| Profile | `/profile` and `/players/:id` | Own: yes | Display name, avatar color, lifetime stats |

Visual direction: dark background (near-black navy), neon cyan / magenta / lime accents, glow via layered shadows, a monospace display font for numbers, motion on hover and screen transitions. Layout is responsive from 360 px wide; the arena canvas scales to fit while keeping a 16:9 aspect ratio.

## 4. Core user flows

Register and land on the dashboard:

1. Player submits the register form.
2. API validates, hashes the password, creates the user and an empty stats row, returns an access token and sets a refresh cookie.
3. Frontend stores the access token in memory and routes to the dashboard.

Create a room and play:

1. Host clicks Create Room. API creates the room in Redis and returns the code plus a room ticket.
2. Frontend opens a Socket.IO connection to the game service (access token in the handshake) and emits `room:join` with the ticket.
3. Other players enter the code. API checks the room exists and has space, returns a ticket; they connect the same way.
4. Everyone sees the lobby roster update live.
5. Host clicks Start. Server broadcasts the countdown, then the match start.
6. During the match the client sends input frames; the server broadcasts state snapshots and events (hits, eliminations, score).
7. Timer hits zero. Server computes results, writes the match to PostgreSQL, updates stats and the leaderboard, broadcasts `match:end`.
8. Results overlay shows the winner. Host can start a rematch.

## 5. Non-functional targets

| Area | Target | How it is checked |
|------|--------|-------------------|
| Server simulation | 30 ticks per second, tick time under 5 ms at 8 players | Game service metric `game_tick_duration_ms`, scraped from `/metrics` |
| State broadcast | 20 snapshots per second | Config `GAME_SNAPSHOT_RATE`, at most the tick rate |
| API latency | p95 under 200 ms | ALB target response time, Prometheus histogram |
| Availability | Survive loss of one Availability Zone for the API | Two AZs, 2+ API tasks in prod |
| Deployment | Zero downtime for the API; announced drain for the game service | Phase 10 runbook |
| Recovery | Roll back a bad release in under 5 minutes | Circuit breaker, CodeDeploy rollback |
| Security | No secrets in Git, images scanned, least-privilege IAM | Pipeline gates, Phase 12 checklist |

## 6. Out of scope for v1

Kept out deliberately so the project finishes: a second game, matchmaking by skill, friends lists, chat, spectators, rejoining a match after disconnect, multiple arenas, payments. The architecture leaves room for them; none are needed to demonstrate the DevOps lifecycle. (Power-ups were originally out of scope and have since been built; see 2b.)
