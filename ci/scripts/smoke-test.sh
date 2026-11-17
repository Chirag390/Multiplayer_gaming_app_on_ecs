#!/usr/bin/env bash
# Checks the deployment from the outside, through CloudFront, the way a player reaches it.
source "$(dirname "$0")/common.sh"
load_settings

log "Smoke test against $PUBLIC_URL"
curl -fsS --retry 6 --retry-delay 10 --retry-all-errors -o /dev/null "$PUBLIC_URL/" \
  && echo "web:  site loads"
curl -fsS --retry 6 --retry-delay 10 --retry-all-errors "$PUBLIC_URL/api/v1/leaderboard" | jq -e '.total >= 0' >/dev/null \
  && echo "api:  leaderboard answers (CloudFront -> ALB -> API -> PostgreSQL)"

# A WebSocket upgrade through CloudFront and the ALB to the game service must answer 101.
# (The socket stays open after 101, so curl ends by timeout; that is expected and silenced.)
status="$(curl -s --http1.1 -o /dev/null -w '%{http_code}' --max-time 5 \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
  -H 'Sec-WebSocket-Key: bmVvbi1hcmVuYS1zbW9rZQ==' \
  "$PUBLIC_URL/socket.io/?EIO=4&transport=websocket" 2>/dev/null || true)"
[ "$status" = "101" ] || fail "game: WebSocket upgrade answered $status, expected 101"
echo "game: WebSocket upgrade works (CloudFront -> ALB -> game)"
log "Deployed: $PUBLIC_URL"
