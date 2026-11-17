# ADR 0010 - Results reach storage through an internal API endpoint (until Phase 5)

Status: Superseded (Phase 5). The endpoint, its route file and INTERNAL_API_TOKEN were deleted; the game server now writes results to PostgreSQL in one transaction (services/game/src/results.ts). Kept for the record of why the bridge existed.

## Context

From Phase 4 the game server decides the result of every game and must store it. The design (docs/02) has the game service write to PostgreSQL directly, but the database does not exist until Phase 5. In Phase 4 the only storage is inside the API process.

## Decision

The game server posts each finished game to `POST /internal/matches` on the API, authenticated with a shared token (`INTERNAL_API_TOKEN`). The path is at the service root, outside `/api/v1`, so the load balancer's path rules never forward it from the internet. The call is retried with backoff, and a result that cannot be delivered is written in full to the game server's log.

The earlier development endpoint that let a browser report its own result (`POST /api/v1/dev/matches`) is removed.

## Consequences

- No client can submit a result any more. Only the service that refereed the game can.
- For one phase the game service depends on the API being reachable at the end of a game. A short API outage delays storage (retries); a long one loses nothing silently (the result is logged).
- Two secrets are now shared between the services: the token signing secret and the internal token. Both come from Secrets Manager in AWS and both services refuse to start in production without them.
- In Phase 5 the game service writes the match, the player lines and the stats update to PostgreSQL in one transaction. This endpoint, its token and this ADR's exception to "the services never call each other" are then deleted.
