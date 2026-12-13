import { Router } from 'express';
import type { ApiMetrics } from '../metrics';
import type { Deps } from './deps';

/**
 * Operational endpoints, at the service root rather than under /api/v1.
 *
 * /health  Liveness: "is this process able to answer?" Used by the ALB target group and
 *          the container health check. It touches no dependency on purpose: if it
 *          checked the database, one slow database minute would mark every task
 *          unhealthy and ECS would replace containers that were perfectly fine.
 * /ready   Readiness: "can this process do useful work right now?" It checks the
 *          dependencies. Used by people and by the pipeline's post-deploy verification.
 */
export function opsRoutes({ repos }: Deps, metrics?: ApiMetrics): Router {
  const router = Router();
  const startedAt = Date.now();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) });
  });

  router.get('/ready', async (_req, res) => {
    let dependencies;
    try {
      dependencies = await repos.health();
    } catch (error) {
      dependencies = [{ name: 'dependencies', ok: false, detail: error instanceof Error ? error.message : 'check failed' }];
    }
    const ready = dependencies.every((d) => d.ok);
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', dependencies });
  });

  /**
   * Prometheus scrape target (Phase 11). Before body parsing and auth, like the
   * health checks: a scrape must never be rate limited or need a token.
   */
  router.get('/metrics', async (_req, res) => {
    if (!metrics) {
      res.status(404).json({ error: 'metrics are not enabled' });
      return;
    }
    res
      .status(200)
      .set('Content-Type', metrics.registry.contentType)
      .send(await metrics.registry.metrics());
  });

  return router;
}
