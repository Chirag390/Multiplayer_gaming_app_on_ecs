# ADR 0001 - Monorepo with npm workspaces

Status: Accepted (Phase 1)

## Context

The product is three deployables (web, api, game) that share a contract: event names, payload types and game constants. If they live in separate repositories, the contract has to be published as a package and versions drift.

## Decision

One Git repository using npm workspaces. `apps/web`, `services/api`, `services/game` and `packages/shared` are workspaces. Infrastructure, pipeline and docs live in the same repository.

## Consequences

- One commit SHA identifies a consistent set of all three images. The pipeline tags every image with it.
- A contract change and the code that uses it land in one commit.
- Docker builds must use the repository root as build context so they can copy `packages/shared`. Dockerfiles are written for that (Phase 6).
- Every push builds everything. Acceptable at this size; path-based build skipping can be added to the Jenkinsfile later.
