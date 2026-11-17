# ADR 0005 - WebSocket-only transport

Status: Accepted (Phase 1)

## Context

Socket.IO by default starts with HTTP long-polling and upgrades to WebSocket. Long-polling makes several HTTP requests per session, and all of them must reach the same task, which requires sticky sessions on the load balancer.

## Decision

Client and server are configured with `transports: ["websocket"]`. No polling fallback.

## Consequences

- A WebSocket is one TCP connection, so it stays on one task without stickiness. ALB stickiness is off, which keeps load distribution even and removes cookie handling at the load balancer.
- Clients on networks that block WebSockets cannot play. Acceptable for a real-time game, where polling latency would be unplayable anyway.
- If polling is ever enabled, target group stickiness must be turned on in the same change.
