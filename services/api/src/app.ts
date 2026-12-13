import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { authenticate, cors, errorHandler, notFound, rateLimit, requestIdFor } from './http/middleware';
import { createApiMetrics } from './metrics';
import { authRoutes } from './routes/auth';
import type { Deps } from './routes/deps';
import { leaderboardRoutes } from './routes/leaderboard';
import { matchRoutes } from './routes/matches';
import { opsRoutes } from './routes/ops';
import { roomRoutes } from './routes/rooms';
import { userRoutes } from './routes/users';

/**
 * Builds the Express application. It does not listen on a port: index.ts does that
 * for the real service, and the tests call this directly and talk to the app in
 * memory. Middleware order matters and is deliberate, top to bottom.
 */
export function createApp(deps: Deps): Express {
  const { config, logger, tokens } = deps;
  const app = express();

  // How many proxies to trust for the client address. See TRUST_PROXY in .env.example.
  app.set('trust proxy', config.trustProxy);
  app.set('etag', false);

  // 1. Logging first, so every request (including ones rejected below) gets an id and a log line.
  app.use(
    pinoHttp({
      logger,
      genReqId: requestIdFor,
      // Put the id at the top level of every log line for this request, where it is easy to query.
      customProps: (req) => ({ requestId: req.id }),
      // The load balancer calls /health every few seconds. Logging each call would bury real traffic.
      autoLogging: { ignore: (req) => req.url === '/health' },
      customLogLevel: (_req, res, error) => (error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      serializers: {
        req: (req) => ({ method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  // 2. Security headers on every response: no MIME sniffing, no framing, a strict
  //    content security policy, and no "X-Powered-By: Express" advertising the stack.
  app.use(helmet());

  if (config.corsOrigin) app.use(cors(config.corsOrigin));

  // 3. Health and metrics sit before body parsing, authentication and rate limiting, so they stay cheap.
  const metrics = deps.metrics ?? createApiMetrics();
  app.use(metrics.middleware);
  app.use(opsRoutes(deps, metrics));

  // 4. The API itself. A small body limit: nothing this API accepts is larger than a few hundred bytes.
  const api = express.Router();
  api.use((_req, res, next) => {
    // Responses carry tokens and personal data. No browser or proxy may store them.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(express.json({ limit: '16kb' }));
  api.use(authenticate(tokens));
  api.use('/auth', authRoutes(deps)); // has its own, stricter limits

  const generalLimit = rateLimit(deps.limiters.create('api', config.rateLimitApiPerMin), 'user-or-ip');
  api.use(generalLimit);
  api.use('/users', userRoutes(deps));
  api.use('/matches', matchRoutes(deps));
  api.use('/leaderboard', leaderboardRoutes(deps));
  api.use('/rooms', roomRoutes(deps));
  app.use('/api/v1', api);

  // 5. Anything that matched nothing, then the one place errors become responses.
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
