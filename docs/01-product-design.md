# 01 - Product Design

## 1. What the product is

Neon Arena is a platform for two top-down 2D games, each for 2 to 8 players per room: Battle, an arena shooter, and Race, a circuit race. Players create a room, choose the game, share a 6-character code, and play. The server runs the simulation; browsers send inputs and draw what the server tells them.

A room hosts one game type for its whole life. Everything outside the game itself is shared: accounts, lobby, room codes, match history, leaderboard.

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

## 2b. Game rules: Race

| Rule | Value | Notes |
|------|-------|-------|
| Mode | Circuit race | First across the line after the last lap wins |
| Players per room | 2 to 8 | Same as Battle |
| Race length | 5 laps | About 75 to 90 seconds |
| Pre-race countdown | 5 seconds | Cars are held on the grid |
| Circuit | One closed loop, 110 units wide, about 3,300 units round | Defined in the shared race file |
| Start | Two abreast behind the start line | Grid order is join order |
| Car | Top speed 320 units/s on the track | Same car for every player |
| Off the track | Top speed drops to 115 units/s | No walls; the grass is the penalty |
| Contact | Cars are solid | Running into the back of another car slows the car behind |
| Lap counting | 55 timing gates round the lap, crossed in order | A car that cuts across the infield skips gates and the lap does not count |
| Finish | Crossing the line after 5 laps | Once the winner is home, everyone else has 20 seconds |
| Time limit | 180 seconds | The race ends then whatever has happened |
| Score | 600, 400, 300, 200, 150, 100, 50, 25 by finishing place | A car that does not finish scores 0 |
| Rematch | Host presses Rematch on the results screen | Same room, same players |

Controls: W or up arrow to accelerate, S or down arrow to brake and reverse, A and D or left and right arrows to steer. On touch devices: hold the right half to accelerate or drag down on it to brake, drag left or right on the left half to steer.

Both games feed one leaderboard, ranked by lifetime score. A battle scores 100 per elimination; a race scores by finishing place.

## 3. Screens

| Screen | Route | Auth | Purpose |
|--------|-------|------|---------|
| Landing | `/` | No | Pitch, animated neon hero, Play / Login buttons |
| Register | `/register` | No | Username, email, password |
| Login | `/login` | No | Email or username + password |
| Dashboard | `/dashboard` | Yes | Player card, quick stats, Create Room / Join Room, recent matches |
| Create room | `/rooms/new` | Yes | Choose Battle or Race and max players, creates room and moves to lobby |
| Join room | `/rooms/join` | Yes | Enter the 6-character code |
| Lobby | `/rooms/:code` | Yes | Roster, room code with copy button, host Start button |
| Play | `/rooms/:code/play` | Yes | Phaser canvas. Battle HUD: timer, HP, live scoreboard, elimination feed. Race HUD: race clock, lap, position, live standings |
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
| Server simulation | 30 ticks per second, tick time under 5 ms at 8 players | Game service metric `game_tick_duration_ms` |
| State broadcast | 20 snapshots per second | Config `GAME_SNAPSHOT_RATE` |
| API latency | p95 under 200 ms | ALB target response time, Prometheus histogram |
| Availability | Survive loss of one Availability Zone for the API | Two AZs, 2+ API tasks in prod |
| Deployment | Zero downtime for the API; announced drain for the game service | Phase 10 runbook |
| Recovery | Roll back a bad release in under 5 minutes | Circuit breaker, CodeDeploy rollback |
| Security | No secrets in Git, images scanned, least-privilege IAM | Pipeline gates, Phase 12 checklist |

## 6. Out of scope for v1

Kept out deliberately so the project finishes: a third game, matchmaking by skill, friends lists, chat, spectators, rejoining a match after disconnect, multiple arenas or circuits, power-ups, payments. The architecture leaves room for them; none are needed to demonstrate the DevOps lifecycle.
