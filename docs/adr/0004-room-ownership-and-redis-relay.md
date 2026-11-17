# ADR 0004 - One owning task per room, Redis relay between tasks

Status: Accepted (Phase 1). Implemented in Phase 5: services/game/src/cluster.ts

## Context

An Application Load Balancer distributes WebSocket connections across game tasks without knowing which room a player wants. With more than one task, players of the same room will land on different tasks. Fargate tasks in private subnets cannot be addressed individually by clients.

## Decision

Each room's simulation runs in exactly one task, recorded as `ownerInstance` in Redis. Tasks that hold sockets for a room they do not own forward inbound events to the owner over Redis pub/sub. The owner broadcasts through the Socket.IO Redis adapter, which fans out to sockets on all tasks.

## Consequences

- The game service scales horizontally behind a plain ALB with no custom routing.
- Relayed players pay roughly one extra millisecond inside the VPC.
- Redis becomes part of the real-time path for multi-task deployments; its latency and availability are now game-affecting and must be monitored.
- If the owning task dies, its rooms die with it. Room migration is out of scope for v1.
- Phase 4 built the single-task path; Phase 5 added the adapter and the relay behind the same `Cluster` interface, so one task and many tasks run the same code.
- Ownership is only honoured while the owner's heartbeat key exists (15 s), so a crashed task cannot leave a room code unusable.
- The ownership script reads a key it is not passed in KEYS, which Redis Cluster mode forbids. ElastiCache therefore runs with cluster mode disabled (docs/06), which is the right size for this game anyway.
