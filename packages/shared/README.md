# packages/shared

Code imported by the web app now and by the API and game services later. One copy of the contract, so the client and the servers cannot drift apart.

| File | Contents | Used by |
|------|----------|---------|
| `constants.ts` | Game rules: speeds, sizes, damage, tick rate, match length | web, game |
| `map.ts` | The arena: walls, spawn points and power-up pads | web, game |
| `sim.ts` | The battle simulation: movement, shooting, collisions, power-ups, streaks, scoring. Pure functions, no I/O | web (practice mode, prediction), game (the authority) |
| `events.ts` | Socket.IO event names | web, game |
| `types.ts` | REST request and response types, the game type (`battle`), error codes | web, api |
| `schemas.ts` | zod validation for register, login, profile, room codes | web (form errors), api (request validation) |
| `roomCode.ts` | Room code alphabet, generator, normaliser | web, api |
| `net.ts` | Socket message schemas and payload types, token issuer and audience | web, api, game |
| `matchStore.ts` | `recordMatch()`: writes a finished game to PostgreSQL. Server-only; the browser bundle never includes it | game, api (tests) |
| `redisKeys.ts` | Every Redis key name the API and the game server share | api, game |

There is no build step: the web app imports the TypeScript source through the npm workspace link and Vite compiles it, and each Node service bundles it into its own `dist/` with esbuild.

```powershell
npm test -w @neon-arena/shared        # 27 tests: battle rules, power-ups, validation
npm run typecheck -w @neon-arena/shared
```
