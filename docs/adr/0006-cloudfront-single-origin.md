# ADR 0006 - CloudFront in front of S3 and the ALB

Status: Accepted (Phase 1)

## Context

The frontend is static and belongs on S3 + CloudFront. If the API lives on a different domain the browser needs CORS, the refresh cookie becomes third-party, and HTTPS on the ALB requires owning a domain for an ACM certificate.

## Decision

One CloudFront distribution with three behaviours: default to S3, `/api/*` and `/socket.io/*` to the ALB. The ALB security group admits only the CloudFront origin-facing prefix list.

## Consequences

- One domain for everything: no CORS in production, first-party cookies.
- HTTPS for players on day one using the cloudfront.net certificate, with no domain purchase.
- The ALB is not directly reachable from the internet even though it sits in public subnets.
- Real client IPs arrive two proxies deep in X-Forwarded-For; Express `trust proxy` must be set correctly for rate limiting.
- Route 53 and ACM are added by a variable when a custom domain exists.
