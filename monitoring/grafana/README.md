# monitoring/grafana

Grafana provisioning and the Neon Arena dashboard JSON.

Built in: Phase 11. The dashboard is provisioned from this directory (no clicking in the UI),
with Prometheus as the data source. Panels, at minimum:

- Game tick duration: p50/p95/p99 of `game_tick_duration_ms`, with the 5 ms budget line
- Live rooms and sockets: `game_rooms`, `game_rooms_playing`, `game_sockets`
- Matches recorded: `rate(game_matches_total[5m])`
- API latency: p50/p95/p99 of `api_request_duration_ms` by route
- API errors: `rate(api_requests_total{status=~"5.."}[5m])`

Metric names and labels are documented in `monitoring/prometheus/README.md`.