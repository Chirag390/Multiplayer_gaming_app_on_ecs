# modules/alb

Internet-facing ALB, target groups for api (3000) and game (3001) with `/health` checks, idle timeout 120 s, and a listener that forwards `/api/*` and `/socket.io/*` only when the secret `X-Origin-Verify` header from CloudFront is present. Everything else gets 403.
