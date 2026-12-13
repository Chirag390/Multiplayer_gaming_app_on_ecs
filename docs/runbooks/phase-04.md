# Phase 4 Runbook - Multiplayer Game Server

> Updated by Phase 5: the internal results endpoint and `INTERNAL_API_TOKEN` described below no longer exist. The game server now writes results to PostgreSQL itself. This runbook is kept as the record of Phase 4; to run the project today, follow `docs/runbooks/phase-05.md`.
> Updated by ADR 0014: the race game was removed. Steps mentioning race rooms, `race.ts` or `RACE_LAPS` are the record of the phase; the game today is the battle only.

## 1. Objective

Make both games real multiplayer. A new service, the game server, runs the battle and race simulations as the authority; browsers send inputs and draw what the server reports. Rooms hold real players who connected from their own browsers, and finished games are stored by the server, not reported by a client.

At the end of this phase two people in two browsers can share a room code and play a full battle or race against each other.

## 2. Architecture

```mermaid
flowchart LR
  subgraph b1["Browser A"]
    ui1["React UI + Phaser scene"]
    net1["NetMatch / NetRace: predict, reconcile, interpolate"]
  end
  subgraph b2["Browser B"]
    net2["NetMatch / NetRace"]
  end
  vite["Vite dev server :5173 (CloudFront + ALB in AWS)"]
  api["API service :3000"]
  subgraph game["Game service :3001"]
    hs["Handshake: verify access token"]
    rooms["Rooms: lobby, host, countdown"]
    loop["Tick loop: 30 per second"]
    sim["packages/shared: sim.ts, race.ts"]
  end

  ui1 --> net1
  net1 -->|"1. POST /api/v1/rooms/:code/join"| vite
  vite --> api
  api -->|"room ticket (signed, 60 s)"| net1
  net1 -->|"2. WebSocket /socket.io + access token"| vite
  net2 -->|"WebSocket /socket.io"| vite
  vite -->|"proxy, ws"| hs
  hs --> rooms
  rooms --> loop
  loop --> sim
  loop -->|"snapshots 20 per second, events"| net1
  loop -->|"snapshots, events"| net2
  loop -->|"3. POST /internal/matches + internal token"| api
```

The decisions that carry this phase:

| Decision | What it means | Why |
|----------|---------------|-----|
| The server is the authority | A client sends key states, an aim angle and a trigger. Position, speed, hits, health, laps and scores are computed on the server | Editing the client changes what one player sees for a fraction of a second, and nothing else (ADR 0003) |
| Same simulation on both sides | `sim.ts` and `race.ts` run on the server as the truth and in the browser for prediction | The browser's guess is right almost always, so corrections are invisible |
| The two services never share a session | The game server verifies the API's signed tokens itself, with the shared secret | Either service can be restarted or deployed without the other. No database call to authenticate a socket |
| The room ticket carries the seat | Name, colour, room, game and room size are inside the signed ticket | The game server needs no access to the API's storage to seat a player |
| One input message for both games | `player:input` is the same for battle and race | One validation schema, one rate limit, one code path |
| Inputs are queued, one consumed per tick | The server applies each input the client predicted with, once, in order | Client and server run the same steps, so prediction matches. A flood of inputs is dropped, not executed |
| Results go to the API over an internal endpoint | `POST /internal/matches` with a shared token; not routed by the load balancer | A bridge for this phase only. In Phase 5 both services write to PostgreSQL and the endpoint is deleted |

### What the browser does to make a remote server feel instant

| Technique | Applies to | What happens |
|-----------|-----------|--------------|
| Prediction | Your own player or car | Your keys take effect at once, using the same movement code as the server |
| Reconciliation | Your own player or car | Each snapshot says which of your inputs the server has processed. Your position is reset to the server's and your unprocessed inputs are replayed on top. If you were honest and the network was kind, nothing visibly changes |
| Interpolation | Everyone else | Others are drawn 100 ms in the past, blended between the two snapshots either side of that moment, so 20 updates a second look smooth |

The code is `apps/web/src/game/net/NetMatch.ts` and `NetRace.ts`.

## 3. What was added

```
neon-arena/
├── package.json                         new scripts: dev:game, build:game, start:game
├── services/game/                       NEW: the game server
│   ├── package.json  tsconfig.json  eslint.config.js  vitest.config.ts  build.mjs
│   ├── .env.example  README.md
│   └── src/  index.ts  server.ts  session.ts  tokens.ts  results.ts  config.ts  logger.ts
│       └── test/  helpers.ts  server.test.ts
├── services/api/
│   └── src/  config.ts            shared development secrets; INTERNAL_API_TOKEN
│       ├── routes/internal.ts     NEW: stores results sent by the game server
│       ├── routes/dev.ts          REMOVED: the browser no longer reports results
│       ├── routes/rooms.ts        the room ticket now carries name, colour and room size
│       └── services/tokens.ts
├── packages/shared/src/
│   └── net.ts                     NEW: every message on the socket, typed and validated
└── apps/web/src/
    ├── game/drivers.ts            NEW: the interface both local and networked games satisfy
    ├── game/net/                  NEW: connection.ts, NetMatch.ts, NetRace.ts
    ├── pages/Lobby.tsx            real roster from the game server (bots only in practice mode)
    ├── pages/Arena.tsx            picks a practice or a networked game; one battle screen for both
    └── pages/RaceRound.tsx        one race screen for both
```

Practice against bots still exists: it is what runs when `VITE_USE_MOCK_API=true`.

## 4. Important code, and what to read in it

| File | Read it for |
|------|-------------|
| `services/game/src/server.ts` | `io.use(...)`: authentication during the handshake, before any event handler can run. `hostAction`: the server decides who the host is. The tick loop at the bottom: fixed timestep, snapshots on two of every three ticks, `volatile` so a slow client skips stale snapshots |
| `services/game/src/session.ts` | `InputQueues`: one input per player per tick, capped. `step()`: the line `stepWorld(this.world, frames, TICK_MS)` is the whole of server authority |
| `services/game/src/tokens.ts` | Verification only. The `typ` check that stops a room ticket being used as an access token |
| `services/game/src/results.ts` | Retry with backoff, no retry on 4xx, and the full result logged if every attempt fails |
| `services/game/src/index.ts` | Graceful shutdown for a stateful service: end games, store results, then exit |
| `services/api/src/routes/internal.ts` | Two layers keeping the internal endpoint private: not routed publicly, and a shared token compared in constant time |
| `packages/shared/src/net.ts` | The wire format, and the zod schema every input is checked against |
| `apps/web/src/game/net/NetMatch.ts` | `clientTick` (prediction), `onSnapshot` (reconciliation), `render` (interpolation) |
| `apps/web/src/game/net/connection.ts` | Ticket from the API, token in the handshake, same-origin `/socket.io` path |
| `services/game/src/test/server.test.ts` | The tampering tests: flooding inputs, claiming a position or a lap count, firing too fast |

## 5. Commands

All commands run in PowerShell from the repository root. If you have not run Phase 3 yet, these steps cover it too.

### 5.1 Install and check

```powershell
cd "$HOME\Desktop\neon-arena"
npm install
npm test
```

Expected: four packages, 117 tests.

```
 Tests  19 passed (19)     <- apps/web
 Tests  33 passed (33)     <- packages/shared
 Tests  51 passed (51)     <- services/api
 Tests  14 passed (14)     <- services/game
```

```powershell
npm run typecheck
npm run lint
```

Expected: no errors.

### 5.2 Start the three processes

Each needs its own PowerShell window. Start them in this order.

Window 1, the API:

```powershell
cd "$HOME\Desktop\neon-arena"
npm run dev:api
```

Expected: `api listening  port: 3000`, then a warning that the built-in development secrets are in use, and one that storage is in memory.

Window 2, the game server:

```powershell
cd "$HOME\Desktop\neon-arena"
npm run dev:game
```

Expected: `game server listening  port: 3001  api: "http://localhost:3000"`, and the same development-secrets warning.

Window 3, the web app, pointed at the real backend:

```powershell
cd "$HOME\Desktop\neon-arena"
Set-Content apps\web\.env.local "VITE_USE_MOCK_API=false"
npm run dev
```

Expected: `Local: http://localhost:5173/`.

Verify all three from a fourth window:

```powershell
Invoke-RestMethod http://localhost:3000/health
Invoke-RestMethod http://localhost:3001/ready
```

Expected: `status : ok`, then `status : ready` with `rooms : 0  playing : 0  sockets : 0`.

To make games short while testing, stop the game server (Ctrl+C) and create `services\game\.env`:

```powershell
Set-Content services\game\.env "MATCH_DURATION_SECONDS=30`nRACE_LAPS=1"
npm run dev:game
```

### 5.3 Play a two-player game on one computer

You need two players, so use two browser windows that do not share cookies: one normal window and one private (incognito) window.

1. Normal window: open http://localhost:5173, register as `alice`, Create room, choose Battle, Create room. Note the code.
2. Private window: open http://localhost:5173, register as `bob`, enter the code under Join a game.
3. Both lobbies now show two players. Only alice has the Start button.
4. Alice presses Start match. Both windows count down and the game begins.
5. Move alice with W A S D. Watch her move in bob's window.

While this runs, look at the game server's terminal: `match started` with the room and a match id, and at the end `match ended` with `reason: "timer"`. In the API's terminal: `POST /internal/matches` 201 and `match recorded`.

To play from a second device on the same network, start the web app with `npm run dev -w @neon-arena/web -- --host`, and open `http://<your-PC-IP>:5173` on the other device. Windows Firewall may ask to allow Node.js.

## 6. Manual test script

| # | Do this | You should see |
|---|---------|----------------|
| 1 | Alice creates a room and waits | "Waiting for a second player"; Start is disabled |
| 2 | Bob joins with the code | Both rosters show alice (Host) and bob, without reloading |
| 3 | Bob's lobby | No Start button; "Waiting for alice to start the game" |
| 4 | Alice starts | Both windows show the same countdown, then the arena |
| 5 | Alice moves and fires | Bob sees it, a fraction of a second later |
| 6 | Alice hits bob four times | Bob is eliminated in both windows; the elimination feed and scoreboard update in both |
| 7 | Wait for 0:00 | Both see the same results. Alice has Rematch; bob sees "Waiting for the host to start a rematch" |
| 8 | Alice presses Rematch | Both windows count down again |
| 9 | Bob closes his window mid-game | Alice's game ends; her scoreboard shows only her |
| 10 | Alice opens the dashboard | The completed battle is in Recent matches. The abandoned one is not |
| 11 | Repeat with a Race room; drive a lap | The lap counter moves in your window and the standings update in the other |
| 12 | Open http://localhost:3001/ready during a game | `rooms: 1, playing: 1, sockets: 2`, and `lastTickMs` well under 5 |
| 13 | Stop the game server (Ctrl+C) during a game | Both windows show "Disconnected" with the reason; the terminal logs `shutting down: ending games and storing results` |
| 14 | Open a room's `/play` address directly in a new tab | You are sent to the lobby, which connects you properly |

### Five experiments worth doing

1. Cheat again, and fail this time. In Phase 2, typing this in the DevTools console teleported you:

   ```js
   __neonMatch.localPlayer.x = 800; __neonMatch.localPlayer.y = 450;
   ```

   Do it now, during a multiplayer battle. You snap straight back, and the other window never sees you move. The server never read your position; it only reads your keys. In a race, `__neonRace.localCar.lapsCompleted = 4` is overwritten by the next snapshot.

2. Watch the protocol. DevTools, Network, filter WS, click the `socket.io` connection, open Messages. You will see `player:input` going up about 30 times a second and `state:snapshot` coming down about 20 times a second, plus the occasional `player:hit`. Each snapshot's `lastSeq` is the server acknowledging your inputs.

3. See interpolation. In the console of the window that is watching the other player:

   ```js
   __neonMatch.world.time            // the moment being drawn
   ```

   It trails the newest snapshot by about 100 ms. That delay is what buys smooth motion from 20 updates a second.

4. Break the trust between the services. Stop the game server, create `services\game\.env` with `JWT_ACCESS_SECRET=a-different-secret-that-is-32-characters-long`, start it, and try to join a room. The lobby reports that your session has ended: the game server can no longer verify tokens the API signed. This is exactly what a wrong secret in one ECS task definition looks like. Delete the line and restart.

5. Prove the internal endpoint is closed to players. With the API running:

   ```powershell
   try { Invoke-RestMethod http://localhost:3000/internal/matches -Method Post -ContentType "application/json" -Body '{}' }
   catch { $_.Exception.Response.StatusCode.value__ }
   ```

   Expected: `401`. A player's access token does not help either; only the service token does. In AWS the load balancer will not even forward the path.

## 7. Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| Lobby: "Cannot reach the game server" | The game service is not running, or not on port 3001 | `npm run dev:game`; check it prints `port: 3001` |
| Lobby: "Your session has ended. Log in again." right after logging in | The API and the game service have different `JWT_ACCESS_SECRET` values | Use the same value in both `.env` files, or leave both empty in development |
| Game ends but nothing appears in match history | The game server could not reach the API, or the internal tokens differ | Game terminal shows `match result could not be stored` with the reason. Check the API is running and `INTERNAL_API_TOKEN` matches |
| Second window logs the first one out | Both windows share cookies | Use a private window, or a different browser, for the second player |
| "You joined this room from another window." | The same account joined twice | One seat per account. Use a second account |
| `Error: listen EADDRINUSE :::3001` | A previous game server is still running | `Get-NetTCPConnection -LocalPort 3001 \| Select-Object OwningProcess`, then `Stop-Process -Id <id>` |
| WebSocket fails with 502 or `ECONNREFUSED` in the Vite terminal | Vite is proxying `/socket.io` to a game server that is down | Start the game server, then reload the page |
| Your own player stutters or snaps back | The browser tab is throttled (in the background) or the machine is under load | Keep both windows visible side by side; background tabs run timers slowly |
| The other player moves in small jumps | Snapshots are arriving late | Check `lastTickMs` at `/ready`; close heavy programs |
| Reloading during a game sends you to the lobby and "That game has already started" | A reload drops the socket and the seat; rejoining mid-game is out of scope | Wait for the game to end and join the rematch |
| Still seeing bots and the "Offline preview" footer | The web app is in practice mode | Create `apps\web\.env.local` with `VITE_USE_MOCK_API=false` and restart `npm run dev` |

## 8. Known limits of this phase (by design)

- One game server process. A room lives in that process's memory. Running several game tasks behind a load balancer needs the Redis relay from ADR 0004, which is Phase 5.
- Storage is still the API's memory. Restarting the API loses accounts and history. Phase 5.
- The API does not learn that a game has started, so it will still issue a ticket for a room that is mid-game; the game server then refuses the join. Shared room state in Redis fixes that in Phase 5.
- No rejoining a game after a disconnect, and no bots in multiplayer rooms.
- Deploying the game server ends running games (results are stored first). Phase 10 addresses this with blue-green deployments.

## 9. Exit checklist

- [ ] `npm install` completed; `npm test` passes (117 tests); typecheck and lint are clean
- [ ] API, game server and web app all start; `/health` and `/ready` answer
- [ ] All 14 manual steps pass with two browser windows
- [ ] The five experiments are done and you can explain each result
- [ ] `npm run build` produces `services\api\dist\index.js`, `services\game\dist\index.js` and `apps\web\dist`
- [ ] No `.env` or `.env.local` file appears in `git status`
- [ ] Changes committed and pushed:

```powershell
git add .
git status
git commit -m "feat: phases 3 and 4 - REST API and authoritative multiplayer game server"
git push
```

- [ ] Approval given to start Phase 5 (PostgreSQL and Redis)
