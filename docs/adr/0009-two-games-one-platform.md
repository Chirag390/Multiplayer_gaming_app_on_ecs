# ADR 0009 - Two games on one platform

Status: Superseded by ADR 0014

## Context

A second game, a circuit race, was added alongside the battle. It could have been built as a separate application with its own services, or folded into the existing platform.

## Decision

A room has a game type, `battle` or `race`, fixed when the room is created. Everything else is shared: accounts, room codes, lobby, the Socket.IO connection, the input message format, match history, the leaderboard, both ECS services, the database and the pipeline. Each game is one pure simulation file in `packages/shared` (`sim.ts`, `race.ts`) and one Phaser scene in the web app. The game service picks the simulation from the room's game type.

## Consequences

- No new service, table, queue or pipeline. The infrastructure in `docs/06` is unchanged.
- The database gains one column on `matches` (`game`) and two nullable columns on `match_players` (`finish_time_ms`, `best_lap_ms`).
- The API gains one field on room creation and returns `game` on rooms and matches.
- Both games send the same `player:input` message, so the server keeps one validation schema and one rate limit.
- One leaderboard ranks lifetime score across both games. The two scoring scales (100 per elimination, 600 down to 25 by finishing place) were chosen to be of similar size but are not strictly comparable. Separate per-game leaderboards can be added later from the `game` column without a migration.
- Operationally the two games are two workloads on one deployment. A release that breaks only the race still rolls back the battle with it. That coupling is accepted for a project of this size.
