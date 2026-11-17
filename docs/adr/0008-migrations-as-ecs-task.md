# ADR 0008 - Database migrations run as a one-off ECS task

Status: Accepted (Phase 1)

## Context

The database is in private subnets with no route from the internet, so nobody can run migrations from a laptop, and nobody should. Running migrations on application start is unsafe when several tasks start at once.

## Decision

The API image contains the migration tool and files. The pipeline runs `aws ecs run-task` with a command override to apply migrations, waits for exit code 0, and only then updates the services.

## Consequences

- Migrations are versioned with the code and applied by the same pipeline, in the same network, with the same credentials path as the application.
- A failed migration stops the deployment before any new task starts.
- Migrations must be backward compatible with the previous release (expand, then contract), because old tasks keep running during a rolling or blue-green deployment. This is the rule that makes rollback possible.
