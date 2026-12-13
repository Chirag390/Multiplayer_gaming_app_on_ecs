# Phase 3 Runbook - Backend API

> Updated after Phase 4. If you are running Phases 3 and 4 together, use the commands in `phase-04.md`; the explanations here still apply. What changed since this was written:
> - The development-only endpoint `POST /api/v1/dev/matches` and its `DEV_ACCEPT_CLIENT_RESULTS` switch are gone. The game server now stores results through `/internal/matches`.
> - In development the API uses a built-in signing secret shared with the game service, so sessions survive an API restart. Accounts still do not, until Phase 5.
> - Test counts are now 19 (web), 27 (shared), 58 (api), 22 (game).
> - Updated by ADR 0014: `POST /rooms` accepts `game: "battle"` only. The example below sends `race` and gets a validation error today; use `{"game":"battle","maxPlayers":4}`.

## 1. Objective

Build the first half of the application tier: a REST API that owns accounts, sessions, profiles, rooms, match history and the leaderboard, and make the frontend use it instead of the in-browser mock.

At the end of this phase the browser talks to a real server for everything except the games themselves, which still run locally against bots until Phase 4. Data is held in the API's memory until Phase 5 adds PostgreSQL and Redis.

## 2. Architecture

```mermaid
flowchart LR
  browser["Browser - React app"]
  vite["Vite dev server :5173"]
  subgraph api["API service :3000 (Express)"]
    mw["Middleware: request id, logging, security headers, body limit, authentication, rate limit"]
    routes["Routes: auth, users, rooms, matches, leaderboard, health, ready"]
    svc["Services: passwords (argon2id), tokens (JWT, refresh)"]
    repos["Repository interfaces"]
    mem[("In-memory stores")]
  end
  shared["packages/shared: types, zod schemas, error codes"]
  later[("PostgreSQL + Redis - Phase 5")]

  browser -->|"page, scripts"| vite
  browser -->|"/api/v1/* (same origin)"| vite
  vite -->|"proxy /api"| mw
  mw --> routes
  routes --> svc
  routes --> repos
  repos --> mem
  repos -.-> later
  routes --> shared
  browser --> shared
```

The decisions that carry this phase:

| Decision | What it means | Why |
|----------|---------------|-----|
| The browser only ever sees one origin | The page comes from `localhost:5173`, and so do its API calls; Vite forwards `/api` to port 3000 | Exactly what CloudFront will do in AWS. No CORS configuration, and the refresh cookie is first-party |
| Repository interfaces | Routes call `repos.users.findByEmail()`, never a database driver | Phase 5 replaces the in-memory stores with PostgreSQL and Redis and no route or test changes. It also lets the whole API be tested with no database |
| One validation source | The API validates with the same zod schemas the forms use (`packages/shared`) | The form and the server cannot disagree about what a valid username is |
| Configuration is validated at start-up | A wrong or missing variable stops the process with a message naming it | A bad deploy fails its first health check instead of half-working. This is what the ECS circuit breaker reacts to in Phase 10 |
| `createApp()` is separate from listening | Tests build the app and call it in memory; `index.ts` adds the port and shutdown handling | 50 integration tests run in about two seconds with no network |
| Liveness and readiness are different endpoints | `/health` touches nothing; `/ready` checks dependencies | A slow database must not cause the load balancer to kill healthy containers |

### How a session works

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API
  B->>A: POST /auth/login (identifier, password)
  A->>A: verify argon2id hash
  A-->>B: 200 accessToken (JSON) + Set-Cookie na_refresh (httpOnly)
  Note over B: access token kept in memory only
  B->>A: GET /users/me (Authorization: Bearer accessToken)
  A-->>B: 200
  Note over B,A: 15 minutes later the access token has expired
  B->>A: GET /matches (Bearer expired token)
  A-->>B: 401
  B->>A: POST /auth/refresh (cookie sent automatically)
  A->>A: look up token hash, revoke it, issue a new pair
  A-->>B: 200 new accessToken + new cookie
  B->>A: GET /matches (Bearer new token)
  A-->>B: 200
```

Three tokens, three jobs:

| Token | Form | Lives | Kept where | Can be revoked |
|-------|------|-------|-----------|----------------|
| Access token | Signed JWT | 15 minutes | JavaScript memory only | No; it simply expires. That is why it is short-lived |
| Refresh token | Random string; only its SHA-256 is stored | 7 days, single use | httpOnly cookie, sent only to `/api/v1/auth` | Yes: logout, rotation, or theft detection |
| Room ticket | Signed JWT | 60 seconds | Passed once to the game server (Phase 4) | No; it expires |

A refresh token is single use. If one is presented twice, two parties hold it, so the API ends every session for that account. `src/routes/auth.ts` has the logic; the test "treats a refresh token used twice as stolen" shows it.

## 3. What was added

```
neon-arena/
├── package.json                    new scripts: dev:api, build:api, start:api
├── package-lock.json               now includes the API's dependencies
├── services/api/
│   ├── package.json  tsconfig.json  eslint.config.js  vitest.config.ts
│   ├── build.mjs                   bundles the service into dist/index.js
│   ├── .env.example                every variable, explained
│   ├── requests.http               every endpoint, ready to send from VS Code
│   ├── README.md
│   └── src/
│       ├── index.ts  app.ts  config.ts  logger.ts  errors.ts
│       ├── http/middleware.ts
│       ├── routes/     auth.ts  users.ts  rooms.ts  matches.ts  leaderboard.ts  ops.ts  dev.ts  deps.ts
│       ├── services/   passwords.ts  tokens.ts
│       ├── repos/      types.ts  memory.ts
│       └── test/       helpers.ts  auth.test.ts  api.test.ts  config.test.ts
├── packages/shared/src/types.ts    two more error codes: FORBIDDEN, PAYLOAD_TOO_LARGE
└── apps/web/
    ├── .env.example
    └── src/lib/api/                http.ts, index.ts: can report practice results to the API in development
```

Endpoints (all under `/api/v1` except the last two):

| Method | Path | Login | Purpose |
|--------|------|-------|---------|
| POST | `/auth/register` | No | Create an account, start a session |
| POST | `/auth/login` | No | Start a session |
| POST | `/auth/refresh` | Cookie | New access token, rotated refresh cookie |
| POST | `/auth/logout` | Cookie | Revoke the refresh token |
| GET | `/users/me` | Yes | Own profile, with email |
| PATCH | `/users/me` | Yes | Change display name or colour |
| GET | `/users/:id` | No | Public profile, no email |
| GET | `/users/:id/stats` | No | Lifetime record and rank |
| POST | `/rooms` | Yes | Create a battle or race room; returns a room ticket |
| POST | `/rooms/:code/join` | Yes | Join by code; returns a room ticket |
| GET | `/rooms/:code` | Yes | Room status |
| GET | `/matches` | Yes | Own history, newest first, cursor-paged |
| GET | `/matches/:id` | Yes | One match, if you played in it |
| GET | `/leaderboard` | No | Ranking by lifetime score |
| GET | `/health` | No | Liveness |
| GET | `/ready` | No | Readiness |

## 4. Important code, and what to read in it

| File | Read it for |
|------|-------------|
| `services/api/src/app.ts` | The middleware order, top to bottom, and the reason for each position. Most Express bugs are ordering bugs |
| `services/api/src/config.ts` | Fail-fast configuration. Note the rules that only apply in production: a real secret is required, secure cookies cannot be turned off, development switches are refused |
| `services/api/src/routes/auth.ts` | The cookie flags and what each one prevents; the identical answer for "wrong password" and "no such account"; refresh rotation and reuse detection |
| `services/api/src/services/tokens.ts` | The `typ` claim, and why verification pins the algorithm. The tests forge four kinds of bad token against it |
| `services/api/src/services/passwords.ts` | Why a password hash is slow on purpose |
| `services/api/src/http/middleware.ts` | `requestIdFor` (one id on the response header, the error body and every log line), `rateLimit` (why `TRUST_PROXY` matters), `errorHandler` (the one place errors become responses) |
| `services/api/src/routes/ops.ts` | Liveness versus readiness |
| `services/api/src/index.ts` | Graceful shutdown on SIGTERM, and why keep-alive is set longer than the load balancer's idle timeout |
| `services/api/src/repos/types.ts` | The seam where PostgreSQL and Redis plug in |
| `services/api/src/routes/dev.ts` | A development-only endpoint done safely: off by default, refused in production, removed next phase |

## 5. Commands

All commands run in PowerShell from the repository root.

### 5.1 Install the new dependencies

```powershell
cd "$HOME\Desktop\neon-arena"
npm install
```

Expected: `added ... packages`. The API brings Express, argon2, jose, pino and their dependencies. argon2 ships a prebuilt Windows binary, so no compiler is needed.

Verify the API workspace is registered:

```powershell
npm ls --workspaces --depth=0
```

Expected: a tree with three top-level entries, `@neon-arena/api`, `@neon-arena/shared` and `@neon-arena/web`, each followed by its own dependencies.

### 5.2 Create the API's environment file

```powershell
Copy-Item services\api\.env.example services\api\.env
git status --short services\api
```

Expected: `.env` does not appear in the `git status` output (it is ignored); `.env.example` and the source files do.

### 5.3 Run the tests

```powershell
npm test
```

Expected: three packages, 101 tests in total.

```
 Tests  18 passed (18)     <- apps/web
 Tests  33 passed (33)     <- packages/shared
 Tests  50 passed (50)     <- services/api
```

Then the static checks:

```powershell
npm run typecheck
npm run lint
```

Expected: no output other than the script names.

### 5.4 Start the API

```powershell
npm run dev:api
```

Expected, in a terminal:

```
INFO: api listening  port: 3000  env: "development"
WARN: JWT_ACCESS_SECRET is not set: using a throwaway secret, so sessions end when the API restarts
WARN: DEV_ACCEPT_CLIENT_RESULTS is on: the API accepts game results reported by browsers
WARN: using in-memory storage: all data is lost when the API stops (PostgreSQL and Redis arrive in Phase 5)
```

The three warnings are deliberate. Each names a development shortcut that a later phase removes. Leave this terminal running.

### 5.5 Call it by hand

Open a second PowerShell window. `Invoke-RestMethod` sends the request and turns the JSON answer into an object.

```powershell
$api = "http://localhost:3000"

Invoke-RestMethod "$api/health"
Invoke-RestMethod "$api/ready" | ConvertTo-Json -Depth 4
```

Expected: `status : ok` with an uptime, then `"status": "ready"` with one dependency.

Register, keeping the cookies in a session object the way a browser would:

```powershell
$body = @{ username = "vex"; email = "vex@example.com"; password = "correct-horse-battery" } | ConvertTo-Json
$r = Invoke-RestMethod "$api/api/v1/auth/register" -Method Post -ContentType "application/json" -Body $body -SessionVariable session
$r.user
$token = $r.accessToken
```

Expected: the user object (id, username, email, displayName, avatarColor, createdAt). There is no password or hash in it.

Look at the cookie the server set:

```powershell
$session.Cookies.GetCookies("$api/api/v1/auth") | Format-List Name, HttpOnly, Path, Expires
```

Expected: `Name : na_refresh`, `HttpOnly : True`, `Path : /api/v1/auth`, expiring in seven days.

Use the access token, then try without it:

```powershell
Invoke-RestMethod "$api/api/v1/users/me" -Headers @{ Authorization = "Bearer $token" }

try { Invoke-RestMethod "$api/api/v1/users/me" } catch { $_.Exception.Response.StatusCode.value__; $_.ErrorDetails.Message }
```

Expected: your profile, then `401` and an error body with `"code":"UNAUTHORIZED"` and a `requestId`.

Refresh the session using only the cookie:

```powershell
$r2 = Invoke-RestMethod "$api/api/v1/auth/refresh" -Method Post -WebSession $session
$r2.accessToken -ne $token
```

Expected: `True`. A new access token was issued and the cookie was rotated.

Create and inspect a room:

```powershell
$headers = @{ Authorization = "Bearer $($r2.accessToken)" }
$room = Invoke-RestMethod "$api/api/v1/rooms" -Method Post -Headers $headers -ContentType "application/json" -Body '{"game":"race","maxPlayers":4}'
$room
Invoke-RestMethod "$api/api/v1/rooms/$($room.code)" -Headers $headers
```

Expected: a 6-character `code`, `game : race`, `isHost : True` and a long `roomTicket`; then the room with `status : lobby` and `playerCount : 1`.

If you prefer clicking to typing, open `services/api/requests.http` in VS Code with the REST Client extension. It contains every endpoint.

### 5.6 Run the frontend against the API

Tell the web app to stop using the mock:

```powershell
Set-Content apps\web\.env.local "VITE_USE_MOCK_API=false"
npm run dev
```

Open http://localhost:5173 with the API still running in the other terminal. The "Offline preview" footer is gone. Register a new account: it now lives in the API, not in the browser.

To go back to the mock, delete `apps\web\.env.local` and restart `npm run dev`.

### 5.7 Build and run the production bundle

```powershell
npm run build:api
Get-Item services\api\dist\index.js | Select-Object Name, Length
```

Expected: `index.js`, about 42 kB. That one file is the API's own code plus the shared package; third-party packages are loaded from `node_modules`.

Prove the production rules work. This must fail:

```powershell
$env:NODE_ENV = "production"; $env:JWT_ACCESS_SECRET = ""; node services\api\dist\index.js; "exit code: $LASTEXITCODE"
Remove-Item Env:NODE_ENV, Env:JWT_ACCESS_SECRET
```

Expected:

```
Invalid configuration:
  - JWT_ACCESS_SECRET: required in production (inject it from Secrets Manager)
exit code: 1
```

## 6. Manual test script

With the API running, and the web app running with `VITE_USE_MOCK_API=false`:

| # | Do this | You should see |
|---|---------|----------------|
| 1 | Register in the browser | Dashboard. In the API terminal: a `POST /api/v1/auth/register` line with status 201 |
| 2 | DevTools, Application, Cookies, `http://localhost:5173` | `na_refresh` with HttpOnly ticked, SameSite Strict, Path `/api/v1/auth` |
| 3 | DevTools, Application, Local Storage | No token anywhere. The access token exists only in memory |
| 4 | DevTools console: `document.cookie` | An empty string. JavaScript cannot see the httpOnly cookie |
| 5 | Reload the page | Still logged in. Network tab shows `POST /api/v1/auth/refresh` returning 200 |
| 6 | Register a second account with the same username in a private window | "That username is taken" under the field; status 409 in the Network tab |
| 7 | Create a room, play a short game, leave | The match appears under Recent matches. Network tab shows `POST /api/v1/dev/matches` 201 |
| 8 | Open the leaderboard | Your account, served by the API |
| 9 | Join with the code `ZZZZZZ` | "No room with the code ZZZZZZ" |
| 10 | Log out, then log in with a wrong password | "Wrong email, username or password." |
| 11 | Stop the API (Ctrl+C) and reload the page | You are logged out, and logging in shows "Cannot reach the server" |
| 12 | Start the API again and try to log in | "Wrong email, username or password." The account is gone: storage is in memory |

### Four experiments worth doing

1. Follow one request through the logs. In the browser, join room `ZZZZZZ`. In DevTools, Network, click the failed request and copy the `X-Request-Id` response header. Find the same id in the API terminal. That is how a player's "it failed" becomes a specific log line. In AWS the same id is what you will search for in CloudWatch Logs Insights.

2. Trip the rate limiter. Send a wrong password eleven times:

   ```powershell
   $bad = '{"identifier":"vex","password":"wrong-password"}'
   1..11 | ForEach-Object {
     try { Invoke-RestMethod "$api/api/v1/auth/login" -Method Post -ContentType "application/json" -Body $bad }
     catch { $_.Exception.Response.StatusCode.value__ }
   }
   ```

   Expected: `401` ten times, then `429`. Wait a minute and it recovers.

3. Watch a graceful shutdown. With the API running, press Ctrl+C in its terminal. Expected: `shutting down: finishing in-flight requests`, then `shutdown complete`. This is what ECS triggers with SIGTERM on every deployment.

4. Read a token. Paste the access token into the debugger at jwt.io (it is decoded in your browser). You can read `sub`, `username`, `typ` and `exp`: a JWT is signed, not encrypted, so never put anything secret in one. Change one character of the payload and the signature check fails, which is the whole point.

## 7. Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| `Error: listen EADDRINUSE: address already in use :::3000` | Another process, often a previous API, holds port 3000 | Stop it, or find it: `Get-NetTCPConnection -LocalPort 3000 \| Select-Object OwningProcess`, then `Stop-Process -Id <id>` |
| `node: bad option: --env-file-if-exists=.env` | Node.js older than 22.9 | Install the current LTS |
| `Invalid configuration:` followed by a variable name | A value in `services\api\.env` is malformed | Fix that variable; the message says what is expected |
| Browser: "Cannot reach the server" | The API is not running, or is on another port | `npm run dev:api`; check it prints `port: 3000` |
| Browser shows the "Offline preview" footer | The web app is still using the mock | Create `apps\web\.env.local` with `VITE_USE_MOCK_API=false` and restart `npm run dev` |
| `502` or `ECONNREFUSED` in the Vite terminal | Vite is proxying `/api` to an API that is down | Start the API |
| Logged out every time the API restarts | The signing secret is regenerated at each start, and storage is in memory | Expected in Phase 3. To keep sessions valid across restarts set `JWT_ACCESS_SECRET` in `.env`; accounts are still lost until Phase 5 |
| `401` on the first page load, in the browser console | The app asks for a session and there is no cookie yet | Expected for a guest. It is how the app learns nobody is logged in |
| `429` while testing | You exceeded 10 login or register attempts in a minute | Wait a minute, or raise `RATE_LIMIT_AUTH_PER_MIN` in `.env` |
| `npm install` fails on `argon2` with a node-gyp error | No prebuilt binary matched (unusual Node version or architecture) | Use the Node LTS on x64; as a last resort install the Visual Studio C++ build tools |
| `Invoke-RestMethod` prints nothing for an error | It throws on 4xx and 5xx | Wrap it: `try { ... } catch { $_.ErrorDetails.Message }` |
| Tests pass alone but one fails in a full run with a timeout | The machine is busy and password hashing is slow by design | Re-run; the timeout is 20 s per test |

## 8. Known limits of this phase (by design)

- Storage is in memory. A restart loses everything, and two API processes would not share data. Phase 5.
- Games still run in the browser against bots. The room ticket is issued but nothing consumes it yet. Phase 4.
- The lobby still fills with bots and does not show other real players, even though the API now knows who joined. Phase 4.
- `POST /api/v1/dev/matches` exists so history and the leaderboard can be exercised. It trusts the browser, so it is development-only and is removed in Phase 4.
- `/metrics` for Prometheus arrives in Phase 11.
- Rate limit counters are per process. With several API tasks they must be shared, which Redis provides in Phase 5.

## 9. Exit checklist

- [ ] `npm install` completed; three workspaces listed
- [ ] `npm test` passes (101 tests); `npm run typecheck` and `npm run lint` are clean
- [ ] The API starts and the PowerShell calls in 5.5 return what is described
- [ ] The web app works against the API with `VITE_USE_MOCK_API=false`; all 12 manual steps pass
- [ ] The four experiments are done and you can explain each result
- [ ] `npm run build:api` produces `dist\index.js`, and it refuses to start in production without a secret
- [ ] `services\api\.env` and `apps\web\.env.local` are not in `git status`
- [ ] Changes committed and pushed:

```powershell
git add .
git status
git commit -m "feat: phase 3 - REST API with auth, rooms, history, leaderboard"
git push
```

- [ ] Approval given to start Phase 4 (multiplayer game server)
