import type { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Counter, Histogram, Registry } from '@prometheus-io/client';

/**
 * Prometheus metrics for the API (Phase 11).
 *
 * A private registry per app instance, not the prom-client global default: tests
 * build many apps in one process and a module-level registry would collide on
 * every registration.
 */
export interface ApiMetrics {
  registry: Registry;
  /** Express middleware: times every request and counts it by route and outcome. */
  middleware(req: Request, res: Response, next: NextFunction): void;
}

export function createApiMetrics(): ApiMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: 'api_' });

  const requestDuration = new Histogram({
    name: 'api_request_duration_ms',
    help: 'HTTP request duration in milliseconds',
    labelNames: ['method', 'route', 'status'],
    // The p95 target is 200 ms; buckets straddle it and the long tail.
    buckets: [5, 10, 25, 50, 100, 200, 500, 1000, 2500],
    registers: [registry],
  });
  const requests = new Counter({
    name: 'api_requests_total',
    help: 'HTTP requests answered',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });

  return {
    registry,
    middleware(req, res, next) {
      const started = process.hrtime.bigint();
      res.on('finish', () => {
        // req.route is set only once Express matched a route. baseUrl carries the mount
        // point (/api/v1, /api/v1/rooms, ...), so the label is the whole path a
        // dashboard cares about. Unmatched paths (404s, scanner probes) share one
        // label instead of one per URL, which would explode the cardinality.
        const matched = req.route ? `${req.baseUrl}${req.route.path as string}` : 'unmatched';
        // A router mounted with router.get('/') reports a trailing slash; keep one style.
        const route = matched.length > 1 && matched.endsWith('/') ? matched.slice(0, -1) : matched;
        const status = String(res.statusCode);
        const elapsed = Number(process.hrtime.bigint() - started) / 1e9;
        requestDuration.observe({ method: req.method, route, status }, elapsed * 1000);
        requests.inc({ method: req.method, route, status });
      });
      next();
    },
  };
}