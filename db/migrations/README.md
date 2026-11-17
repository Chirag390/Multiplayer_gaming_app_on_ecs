# db/migrations

PostgreSQL schema migrations: plain SQL files, applied in file-name order.

| File | What it creates |
|------|-----------------|
| `0001_initial.sql` | users, refresh_tokens, matches, match_players, player_stats, and the citext extension |

Apply them:

```powershell
npm run migrate                     # locally, against DATABASE_URL (default: the Compose database)
node services/api/dist/migrate.js   # the built runner; in AWS a one-off ECS task (ADR 0008)
```

The runner is `services/api/src/migrate.ts`. Each file runs once, in its own transaction, and is then recorded in the `schema_migrations` table. Running it again does nothing. Two runners started at once are safe: an advisory lock makes the second wait, then find nothing to do.

Rules:

- Never edit a file that has been applied anywhere. Add a new one (`0002_...sql`).
- Forward-only. There are no "down" migrations: undoing a change is a new migration.
- Backward compatible with the previous release (expand, then contract), because the old version keeps running during a deployment.
