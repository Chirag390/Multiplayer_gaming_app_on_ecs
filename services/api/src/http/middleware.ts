import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ERROR_CODES, type ApiErrorBody } from '@neon-arena/shared';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import type { z } from 'zod';
import { AppError, errors } from '../errors';
import type { AccessClaims, TokenService } from '../services/tokens';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Every request gets an id. It is returned in the X-Request-Id header, included in
 * every error body, and stamped on every log line for the request. A player reporting
 * "it failed, reference 3f2a..." can be matched to the exact log lines in seconds.
 *
 * An id sent by the caller is kept if it looks sane, so one id can follow a request
 * across services. Anything else is replaced, so callers cannot inject text into logs.
 */
export function requestIdFor(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', id);
  return id;
}

/** Parses input with a zod schema, turning failures into the contract's 400 response. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  // One message per field (the first), which is what a form can actually show.
  const details: { path: string; message: string }[] = [];
  for (const issue of result.error.issues) {
    const path = issue.path.join('.');
    if (!details.some((d) => d.path === path)) details.push({ path, message: issue.message });
  }
  throw errors.validation('Some fields need fixing.', details);
}

interface AuthLocals {
  auth?: AccessClaims;
  /** A token was sent but did not verify. */
  authFailed?: boolean;
}

/**
 * Reads the Bearer token if there is one. It never rejects: public routes work
 * without a token, and the rate limiter wants to know who is calling before any
 * route decides whether login is required.
 */
export function authenticate(tokens: TokenService): RequestHandler {
  return async (req, res, next) => {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      const claims = await tokens.verifyAccess(header.slice('Bearer '.length).trim());
      const locals = res.locals as AuthLocals;
      if (claims) locals.auth = claims;
      else locals.authFailed = true;
    }
    next();
  };
}

export const requireAuth: RequestHandler = (_req, res, next) => {
  const locals = res.locals as AuthLocals;
  if (locals.auth) return next();
  next(errors.unauthorized(locals.authFailed ? 'Your session has ended. Log in again.' : 'Log in to continue.'));
};

/** For handlers behind requireAuth. */
export function authOf(res: Response): AccessClaims {
  const auth = (res.locals as AuthLocals).auth;
  if (!auth) throw errors.unauthorized();
  return auth;
}

export type RateLimitKey = 'ip' | 'user-or-ip';

/**
 * Rejects callers that exceed a request budget. `req.ip` is only the real client
 * address when Express knows how many proxies are in front of it (TRUST_PROXY);
 * get that wrong behind a load balancer and every player shares one budget.
 */
export function rateLimit(limiter: RateLimiterAbstract, key: RateLimitKey): RequestHandler {
  return async (req, res, next) => {
    const auth = (res.locals as AuthLocals).auth;
    const who = key === 'user-or-ip' && auth ? `user:${auth.userId}` : `ip:${req.ip ?? 'unknown'}`;
    try {
      await limiter.consume(who);
      next();
    } catch (rejection) {
      if (rejection instanceof Error) return next(rejection);
      const waitMs = (rejection as { msBeforeNext?: number }).msBeforeNext ?? 1000;
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(waitMs / 1000))));
      next(errors.rateLimited());
    }
  };
}

/** Only used when the browser is served from a different origin than the API, which the default setup avoids. */
export function cors(origin: string): RequestHandler {
  return (req, res, next) => {
    if (req.headers.origin === origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-Request-Id');
        res.setHeader('Access-Control-Max-Age', '600');
        res.status(204).end();
        return;
      }
    }
    next();
  };
}

export const notFound: RequestHandler = (req, _res, next) => {
  next(errors.notFound(`No route for ${req.method} ${req.path}.`));
};

function requestId(req: Request): string | undefined {
  return typeof req.id === 'string' ? req.id : undefined;
}

/**
 * The single place a response is written for a failed request. Known errors go
 * out as they are. Anything unexpected is logged in full and answered with a
 * generic message, so stack traces and internal details never reach a client.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  let failure: AppError;
  const bodyError = error as { type?: string };

  if (error instanceof AppError) {
    failure = error;
  } else if (bodyError.type === 'entity.parse.failed') {
    failure = errors.validation('The request body is not valid JSON.');
  } else if (bodyError.type === 'entity.too.large') {
    failure = new AppError(413, ERROR_CODES.PAYLOAD_TOO_LARGE, 'The request body is too large.');
  } else {
    req.log.error({ err: error }, 'unhandled error');
    failure = new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Something went wrong on our side. Try again.');
  }

  const body: ApiErrorBody = {
    error: {
      code: failure.code,
      message: failure.message,
      requestId: requestId(req),
      details: failure.details,
    },
  };
  res.status(failure.status).json(body);
};
