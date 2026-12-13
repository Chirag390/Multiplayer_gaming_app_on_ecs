# monitoring/prometheus

Prometheus scrape config and alert rules for the two services.

## What the services already expose (Phase 11 groundwork, in code)

Both services serve `GET /metrics` in the Prometheus text format, on the same port as their
health endpoints, before authentication and rate limiting:

| Service | Metric | Meaning |
|---------|--------|---------|
| api | `api_request_duration_ms` (histogram) | Request latency by method, route, status. The p95 target is 200 ms |
| api | `api_requests_total` (counter) | Requests answered, by method, route, status |
| api | `api_*` (default metrics) | CPU, memory, event-loop lag, open handles |
| game | `game_tick_duration_ms` (histogram) | Wall-clock time per simulated tick. Budget: under 5 ms at 8 players |
| game | `game_matches_total` (counter) | Matches whose results were stored |
| game | `game_rooms`, `game_rooms_playing`, `game_sockets` (gauges) | Live room and connection counts |
| game | `game_*` (default metrics) | CPU, memory, event-loop lag |

The `route` label is the matched Express path (`/api/v1/leaderboard`), never the raw URL, so
player-supplied ids cannot explode the label cardinality.

## Scrape config (local)

```yaml
scrape_configs:
  - job_name: api
    static_configs: [{ targets: ['localhost:3000'] }]
  - job_name: game
    static_configs: [{ targets: ['localhost:3001'] }]
```

In ECS the two services register in Cloud Map / the ALB target groups; the Phase 11 runbook
replaces the static targets with service discovery.

## Still to build in Phase 11

- Alert rules: tick p99 over budget, API 5xx rate, no healthy targets, match-recording failures
- CloudWatch dashboard and alarms (ECS, ALB, RDS, Redis) with SNS notification
- Grafana provisioning and the Neon Arena dashboard JSON