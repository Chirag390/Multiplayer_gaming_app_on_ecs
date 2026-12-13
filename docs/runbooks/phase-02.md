# Phase 2 Runbook - Frontend Development

> Updated by ADR 0014. When this phase ran, the project had two games: the battle and a circuit race. The race was later removed everywhere (simulation, scenes, events, types). Steps below that mention Race are kept as the record of the phase; the game today is the battle only, with power-ups, kill streaks and touch controls.

## 1. Objective

Build the complete presentation tier: every screen, the design system, the API client, and two playable games, a battle and a race. At the end of this phase you can register, create a room, play a full battle or race against bots, see results, and find that game in your history and on the leaderboard, all with no backend running.

Why the frontend comes first: it forces the contract (types, validation, error codes) to be written down and exercised before any server code exists. Phase 3 then builds an API that has to satisfy screens that already work.

## 2. Architecture

```mermaid
flowchart LR
  subgraph browser["Browser"]
    pages["Pages (React Router)"]
    auth["AuthContext"]
    apiif["Api interface"]
    mock["mock.ts - in-browser backend"]
    http["http.ts - REST client"]
    hud["HUD (React)"]
    scene["ArenaScene (Phaser)"]
    match["LocalMatch - match driver + bots"]
  end
  shared["packages/shared: types, schemas, constants, map, simulation"]
  store[("localStorage")]
  server["API service (Phase 3)"]

  pages --> auth
  pages --> apiif
  auth --> apiif
  apiif -->|"VITE_USE_MOCK_API=true"| mock
  apiif -.->|"false, from Phase 3"| http
  mock --> store
  http -.-> server
  pages --> hud
  hud -->|"subscribes"| match
  scene -->|"inputs in, state out"| match
  match --> shared
  mock --> shared
  pages --> shared
```

Four decisions carry this phase:

| Decision | What it means | Why |
|----------|---------------|-----|
| One `Api` interface, two implementations | Screens call `api.login()`, `api.createRoom()`. They do not know whether the mock or the HTTP client answered | Phase 3 switches to the real API by changing one environment variable. No screen changes |
| The simulations live in `packages/shared` | Battle rules (`sim.ts`) and race rules (`race.ts`) are pure TypeScript with no browser or server code | The browser runs them now for practice games. The game server runs the same files as the authority in Phase 4. The client keeps using them for prediction |
| Two games, one platform | A room has a game type, `battle` or `race`. Accounts, rooms, lobby, history, leaderboard and the input message format are shared | A second game adds no new service, table or pipeline. It is a second workload on the same infrastructure (ADR 0009) |
| React owns the page, Phaser owns one canvas | Both talk to the match driver. They never share state directly | React re-rendering 60 times a second would be wasteful; Phaser drawing menus would be painful. Each does what it is good at |
| Phaser is lazy-loaded | It is a separate file fetched only when an arena is shown | Phaser is about 1.2 MB. The landing page text appears without waiting for it |

Token handling, which you will be asked about in interviews: the access token is kept in memory only (a variable inside `http.ts`), never in localStorage. The refresh token is an httpOnly cookie that JavaScript cannot read. On a 401 the client refreshes once and repeats the request; simultaneous failures share one refresh call. Read `apps/web/src/lib/api/http.ts`; the tests in `http.test.ts` show each behaviour.

## 3. What was added

```
neon-arena/
├── package.json                 npm workspaces root + scripts
├── package-lock.json            exact dependency versions (commit this)
├── packages/shared/
│   ├── package.json  tsconfig.json  README.md
│   └── src/
│       ├── constants.ts  map.ts  roomCode.ts  events.ts  types.ts  schemas.ts
│       ├── sim.ts               the battle simulation
│       ├── race.ts              the race simulation
│       ├── sim.test.ts  race.test.ts  schemas.test.ts
│       └── index.ts
└── apps/web/
    ├── package.json  vite.config.ts  tsconfig.json  eslint.config.js
    ├── index.html  .env.example  README.md  public/favicon.svg
    └── src/
        ├── main.tsx  App.tsx  index.css  vite-env.d.ts
        ├── auth/        AuthContext.tsx  RequireAuth.tsx
        ├── components/  AppShell.tsx  Bits.tsx  Feedback.tsx  Field.tsx  ScoreTable.tsx
        │                RaceTable.tsx  BotHostRematch.tsx
        ├── pages/       Landing  Login  Register  Dashboard  CreateRoom  JoinRoom  Lobby
        │                Arena  RaceRound  Leaderboard  Matches  MatchDetailPage  Profile
        │                PlayerProfile  NotFound
        ├── game/        ArenaScene.ts  PhaserGame.tsx  LocalMatch.ts  bots.ts
        │                botRoster.ts  AttractArena.tsx  roomSession.ts
        │                race/RaceScene.ts  race/LocalRace.ts  race/raceBots.ts
        └── lib/         config.ts  format.ts  storage.ts  useAsync.ts  useReducedMotion.ts
            └── api/     types.ts  http.ts  mock.ts  index.ts  http.test.ts  mock.test.ts
```

Screens and routes:

| Route | Screen | Login required |
|-------|--------|----------------|
| `/` | Landing, with a live bot match behind the headline | No |
| `/login`, `/register` | Auth forms with field validation | No |
| `/dashboard` | Create or join a room, lifetime record, recent matches | Yes |
| `/rooms/new`, `/rooms/join` | Create room (choose battle or race), join by code | Yes |
| `/rooms/:code` | Lobby: room code, roster, start | Yes |
| `/rooms/:code/play` | Battle: canvas, timer, health, scoreboard, elimination feed, results, rematch. Race: track, race clock, lap and position, live standings, results, rematch | Yes |
| `/leaderboard` | Global ranking | No |
| `/matches`, `/matches/:id` | Match history and one match in detail | Yes |
| `/profile` | Edit display name and colour | Yes |
| `/players/:id` | Any player's public profile | No |

## 4. Important code, and what to read in it

| File | Read it for |
|------|-------------|
| `packages/shared/src/sim.ts` | `stepWorld()` is one tick of the game. Note that fire rate is checked against simulated time, not anything the client sends, and that projectile hits test the whole path travelled (`segmentCircleHit`), so a fast projectile cannot skip through a player between ticks |
| `packages/shared/src/race.ts` | `driveCar()` applies the speed limit on whoever runs the simulation, and `checkGate()` counts a lap only when every timing gate was crossed in order. Cutting across the infield skips gates, so the lap does not count. This is the race's version of "the server decides" |
| `apps/web/src/game/LocalMatch.ts` | The fixed-timestep loop in `update()`: real time is accumulated and the simulation always advances in equal 33.3 ms steps. The server will use the same pattern |
| `apps/web/src/game/ArenaScene.ts` | `draw()` blends between the last two ticks (`alpha`), which is why 30 simulation steps a second look smooth on a 60 Hz or 144 Hz screen. This is the interpolation described in `docs/05` |
| `apps/web/src/lib/api/http.ts` | Access token in memory, refresh on 401, one shared refresh |
| `apps/web/src/lib/api/mock.ts` | Same response shapes and error codes as `docs/04-api-contract.md`. This file is effectively a specification for Phase 3 |
| `apps/web/src/lib/config.ts` | Build-time configuration. `VITE_` values are replaced by literals during the build, so a built bundle cannot be reconfigured afterwards and can never hold a secret |
| `apps/web/vite.config.ts` | The dev proxy sends `/api` to port 3000 and `/socket.io` to port 3001: the same path routing CloudFront will do in AWS |
| `apps/web/src/index.css` | Design tokens. Colour has a fixed meaning: cyan is you and your primary action, pink is opponents and destructive actions, yellow is score and time |

## 5. Commands

All commands run in PowerShell from the repository root.

### 5.1 Check Node.js

```powershell
cd "$HOME\Desktop\neon-arena"
node --version
npm --version
```

You need Node.js 22.12 or newer (`.nvmrc` says 24, the current LTS line). If `node --version` prints something older, install the LTS release from nodejs.org and open a new PowerShell window.

### 5.2 Install dependencies

```powershell
npm install
```

Expected: `added ... packages` and a `node_modules` folder at the repository root. One install covers both workspaces (`apps/web` and `packages/shared`).

Verify the workspace link, which is how the web app sees the shared package:

```powershell
npm ls @neon-arena/shared
```

Expected: a small tree in which `@neon-arena/shared@0.2.0` points to `.\packages\shared`. The arrow means it is a link to the folder in this repository, not a copy downloaded from the npm registry.

About the audit message: `npm install` ends with a line such as "10 moderate severity vulnerabilities". Do not run `npm audit fix --force`; it would downgrade ESLint and break the lint setup. Triage it instead, which is what you would do on a real team:

```powershell
npm audit --omit=dev
```

Expected: `found 0 vulnerabilities`. The findings are in development tooling (the linter's dependency chain), not in anything that ships to a browser. Phase 9 turns this exact check into a pipeline gate.

### 5.3 Run the development server

```powershell
npm run dev
```

Expected:

```
  VITE v8.x.x  ready in ... ms
  ➜  Local:   http://localhost:5173/
```

Open http://localhost:5173. Leave this terminal running; stop it with Ctrl+C.

### 5.4 Run the automated checks

In a second PowerShell window:

```powershell
npm run typecheck
npm run lint
npm test
```

Expected: typecheck and lint print no errors. `npm test` reports two packages:

```
 Test Files  2 passed (2)
      Tests  16 passed (16)        <- apps/web: API client and mock backend
 Test Files  3 passed (3)
      Tests  33 passed (33)        <- packages/shared: battle rules, race rules, validation
```

### 5.5 Build the production bundle

```powershell
npm run build
```

Expected: a list of files ending in `✓ built in ...`, including one large `PhaserGame-*.js` (about 1.2 MB, 320 kB gzipped) and a much smaller `index-*.js` (about 300 kB, 92 kB gzipped). The split is the lazy loading at work.

Look at what was produced. This folder is the entire frontend deployable:

```powershell
Get-ChildItem apps\web\dist
Get-ChildItem apps\web\dist\assets | Sort-Object Length -Descending | Select-Object -First 8 Name, Length
```

Serve the built files the way a static host would:

```powershell
npm run preview
```

Open http://localhost:4173. This is the production build, not the dev server.

## 6. Manual test script

Do these in order with the dev server running. Each line is something that must work before the phase is closed.

| # | Do this | You should see |
|---|---------|----------------|
| 1 | Open `/` | The neon sign flickers on once; bots are fighting behind the text |
| 2 | Click Play now, submit the empty form | An error under each of the three fields |
| 3 | Register with a username, email and a 10+ character password | You land on the dashboard; your name is in the top bar |
| 4 | Reload the page | You are still logged in |
| 5 | Create room, pick a size, Create room | A lobby with a 6-character code; bots arrive one by one |
| 6 | Start match | A 5 second countdown, then you can move with W A S D, aim with the mouse, fire with click or Space |
| 7 | Get eliminated | "Eliminated", a 3 second wait, then you reappear blinking (spawn protection) |
| 8 | Wait for 0:00 | Results with a winner and the final table |
| 9 | Rematch | A new countdown with scores reset |
| 10 | Leave room | Dashboard; your record and Recent matches now show the match |
| 11 | Open Leaderboard and Match history, click a match | Your row is highlighted; the match page lists every player |
| 12 | Profile: change name and colour, Save changes | "Changes saved"; the top bar updates |
| 13 | Join a room with the code `ARENA2` | A battle lobby hosted by a bot, which starts the match itself |
| 14 | Join with the code `ZZZZZZ` | "No room with the code ZZZZZZ" |
| 15 | Log out, then open `/dashboard` | You are sent to the login screen, and back to the dashboard after logging in |
| 16 | Open `/anything-else` | "This page does not exist" |
| 17 | Narrow the window to phone width | Every screen still fits; tables scroll sideways inside their panel |
| 18 | Create room, choose Race, Start race | A grid of cars behind a chequered line, a countdown, then W accelerates, S brakes, A and D steer |
| 19 | Drive one full lap following the arrows | The lap counter goes to "2 of 5" and a last-lap time appears |
| 20 | Drive onto the grass | "Off the track" and the car slows sharply |
| 21 | Cut straight across the middle to the far side of the track | "You skipped part of the lap"; the lap does not count until you drive back to the bar of light |
| 22 | Finish five laps, or wait | Once the winner is home a 20 second countdown starts; then results with finish times and points |
| 23 | Open Match history | The race is listed with Game = Race and your finish time or "Did not finish" |
| 24 | Join a room with the code `RACE22` | A race lobby hosted by a bot, which starts the race itself |

To make step 8 quick, create `apps\web\.env.local` containing `VITE_PRACTICE_MATCH_SECONDS=30` and restart `npm run dev`. Delete the file afterwards.

### Three experiments worth doing

1. See where your data is. Browser DevTools (F12), Application tab, Local Storage, `http://localhost:5173`, key `neon-arena.mock.v1`. Your account and matches are there. Your password is not: only a salted hash is stored. Delete the key and reload to reset everything.

2. Cheat, and understand why it works. During a match, open the DevTools console and run:

   ```js
   __neonMatch.localPlayer.x = 800; __neonMatch.localPlayer.y = 300;
   ```

   You teleport. In a race the equivalent is `__neonRace.localCar.lapsCompleted = 4`, which hands you the final lap. Both work because in Phase 2 the simulation runs in your browser, and anything in the browser belongs to the player. This is the whole argument for an authoritative server (ADR 0003). After Phase 4 the same command will do nothing lasting: the server's next snapshot puts you back. (`__neonMatch` and `__neonRace` exist only under `npm run dev`; they are stripped from production builds.)

3. Prove configuration is baked in at build time. Run `npm run build`, then search the output:

   ```powershell
   Select-String -Path apps\web\dist\assets\index-*.js -Pattern "/api/v1" -SimpleMatch -Quiet
   ```

   `True` means the API path is a literal string inside the JavaScript. Changing `.env` now does nothing until you rebuild. Remember this in Phase 8, when the question is "why does the deployed frontend still call the old URL".

## 7. Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| `npm : File ...\npm.ps1 cannot be loaded because running scripts is disabled` | PowerShell execution policy | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or call `npm.cmd` instead of `npm` |
| `'vite' is not recognized` or `Cannot find module` | `npm install` was not run, or was run inside `apps\web` | Run `npm install` from the repository root |
| `npm error engine Unsupported engine` or a syntax error on start | Node.js older than 22.12 | Install the current LTS, open a new terminal |
| `Port 5173 is in use` | Another dev server is running | Stop it, or `npm run dev -- --port 5174` |
| `EPERM` or `EBUSY` during `npm install` | OneDrive or antivirus locking files in `node_modules` | Close editors, retry; if it persists move the repository to `C:\dev\neon-arena` |
| `Cannot find module @rolldown/binding-win32-x64-msvc` (or a similar native binding) | `node_modules` was copied from another OS or a partial install | Delete `node_modules` (not `package-lock.json`) and run `npm install` |
| Blank page when opening `dist\index.html` by double-click | The bundle uses absolute paths and must be served over HTTP | Use `npm run preview` |
| Arena shows a black box | WebGL blocked or very old GPU driver | Try another browser; Phaser falls back to Canvas rendering when it can |
| Keys do nothing in the arena | The canvas does not have focus | Click the arena once |
| Logged out after closing the browser in a private window | Private windows discard localStorage | Expected in mock mode |
| Reloading the arena sends you to the lobby | The roster is held in memory only in Phase 2 | Expected; Phase 4 keeps it on the server |

## 8. Known limits of this phase (by design)

- Opponents are bots and the match runs in your browser. Real multiplayer over Socket.IO is Phase 4.
- Accounts exist only in this browser. The real API and database are Phases 3 and 5.
- The browser reports its own match result to the mock backend. A real server must never accept that; from Phase 4 the game server decides and stores results.
- No container, no AWS. The build output in `apps\web\dist` is what Phase 6 puts in an Nginx image and Phase 7 uploads to S3.

## 9. Exit checklist

- [ ] `npm install` completed; `npm ls @neon-arena/shared` shows the workspace link
- [ ] `npm run typecheck`, `npm run lint` and `npm test` pass (49 tests)
- [ ] `npm run build` succeeds and `npm run preview` serves the game
- [ ] All 24 steps of the manual test script pass
- [ ] The three experiments are done and you can explain each result
- [ ] Changes committed and pushed:

```powershell
git add .
git status          # node_modules and dist must NOT appear
git commit -m "feat: phase 2 - frontend, battle and race simulations, practice games"
git push
```

- [ ] Approval given to start Phase 3 (backend API)
