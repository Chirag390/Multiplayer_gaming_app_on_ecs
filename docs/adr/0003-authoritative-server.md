# ADR 0003 - Authoritative game server

Status: Accepted (Phase 1)

## Context

In a browser game the client is fully under the player's control. Any state the client is trusted to report (position, hits, score) can be forged from the developer console.

## Decision

Clients send input frames only. The game service runs the simulation at 30 ticks per second, decides all positions, hits, damage and scores, and broadcasts snapshots. Clients predict and interpolate for smoothness but the server's state always wins.

## Consequences

- Speed hacks, teleporting and fake hits are impossible by construction, not by detection.
- The server does real CPU work per room; game task sizing and the tick-duration metric become operational concerns.
- Movement code is shared between client and server so prediction matches. It lives in `packages/shared`.
