# ADR 0002 - API and game server are separate services

Status: Accepted (Phase 1)

## Context

REST traffic is short, stateless and CPU-light. Game traffic is long-lived WebSockets with an in-memory simulation. They fail differently, scale on different signals and tolerate deployments differently.

## Decision

Two Node.js services, two container images, two ECS services, two ALB target groups. They never call each other; they coordinate through Redis and a shared token secret.

## Consequences

- The API can be rolled at any time with zero impact on live matches.
- The game service can be sized and scaled on active rooms without paying for idle API capacity.
- A crash loop in one does not take down the other.
- Two task definitions, two log groups, two sets of alarms to maintain.
