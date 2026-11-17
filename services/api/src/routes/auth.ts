import {
  DEFAULT_AVATAR_COLOR,
  ERROR_CODES,
  loginSchema,
  registerSchema,
  type AuthResult,
} from '@neon-arena/shared';
import { Router, type CookieOptions, type Request, type Response } from 'express';
import { errors } from '../errors';
import { parse, rateLimit } from '../http/middleware';
import { UniqueViolation, type UserRecord } from '../repos/types';
import { burnVerificationTime, hashPassword, verifyPassword } from '../services/passwords';
import { toUser, type Deps } from './deps';

export const REFRESH_COOKIE = 'na_refresh';
const AUTH_PATH = '/api/v1/auth';

export function authRoutes({ config, repos, tokens, limiters }: Deps): Router {
  const router = Router();

  // Guessing passwords and mass-creating accounts are the two abuses worth slowing down hardest.
  const credentialLimit = rateLimit(limiters.create('auth', config.rateLimitAuthPerMin), 'ip');
  const refreshLimit = rateLimit(limiters.create('refresh', config.rateLimitAuthPerMin * 3), 'ip');

  /*
    The refresh token cookie:
      httpOnly  JavaScript cannot read it, so a script injected into the page cannot steal it.
      secure    Sent over HTTPS only (off for http://localhost in development).
      sameSite  'strict': never sent on requests started by another site, which blocks CSRF.
      path      Only sent to the auth endpoints, not with every API call.
  */
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: AUTH_PATH,
  };

  async function startSession(req: Request, res: Response, user: UserRecord, status: number): Promise<void> {
    const refresh = tokens.newRefreshToken();
    const lifetimeMs = config.refreshTokenTtlDays * 24 * 60 * 60 * 1000;
    await repos.refreshTokens.create({
      userId: user.id,
      tokenHash: refresh.hash,
      expiresAt: new Date(Date.now() + lifetimeMs),
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200),
    });
    res.cookie(REFRESH_COOKIE, refresh.token, { ...cookieOptions, maxAge: lifetimeMs });
    const body: AuthResult = { user: toUser(user), accessToken: await tokens.signAccess(user) };
    res.status(status).json(body);
  }

  router.post('/register', credentialLimit, async (req, res) => {
    const input = parse(registerSchema, req.body);
    let user: UserRecord;
    try {
      user = await repos.users.create({
        username: input.username,
        email: input.email,
        passwordHash: await hashPassword(input.password),
        displayName: input.username,
        avatarColor: DEFAULT_AVATAR_COLOR,
      });
    } catch (error) {
      // The store enforces uniqueness (a UNIQUE constraint in PostgreSQL), so two
      // simultaneous registrations for one name cannot both succeed.
      if (error instanceof UniqueViolation) {
        throw error.field === 'username'
          ? errors.conflict(ERROR_CODES.USERNAME_TAKEN, 'That username is taken. Try another.', [
              { path: 'username', message: 'That username is taken' },
            ])
          : errors.conflict(ERROR_CODES.EMAIL_TAKEN, 'An account with that email already exists. Log in instead.', [
              { path: 'email', message: 'Already registered' },
            ]);
      }
      throw error;
    }
    await startSession(req, res, user, 201);
  });

  router.post('/login', credentialLimit, async (req, res) => {
    const input = parse(loginSchema, req.body);
    const user = input.identifier.includes('@')
      ? await repos.users.findByEmail(input.identifier)
      : await repos.users.findByUsername(input.identifier);

    // One message and one duration for "no such account" and "wrong password",
    // so this endpoint cannot be used to find out which accounts exist.
    if (!user) {
      await burnVerificationTime(input.password);
      throw errors.invalidCredentials();
    }
    if (!(await verifyPassword(user.passwordHash, input.password))) throw errors.invalidCredentials();

    await startSession(req, res, user, 200);
  });

  router.post('/refresh', refreshLimit, async (req, res) => {
    const presented = readCookie(req, REFRESH_COOKIE);
    const record = presented ? await repos.refreshTokens.findByHash(tokens.hashRefreshToken(presented)) : null;

    if (!record) {
      res.clearCookie(REFRESH_COOKIE, cookieOptions);
      throw errors.unauthorized('Your session has ended. Log in again.');
    }

    if (record.revokedAt) {
      // A refresh token is single-use. Seeing a used one again means two parties hold it:
      // the real browser and someone who copied it. End every session for the account.
      await repos.refreshTokens.revokeAllForUser(record.userId);
      req.log.warn({ userId: record.userId }, 'refresh token reuse detected; all sessions revoked');
      res.clearCookie(REFRESH_COOKIE, cookieOptions);
      throw errors.unauthorized('Your session has ended. Log in again.');
    }

    const user = record.expiresAt.getTime() > Date.now() ? await repos.users.findById(record.userId) : null;
    await repos.refreshTokens.revoke(record.id); // rotation: the old token is spent whatever happens next
    if (!user) {
      res.clearCookie(REFRESH_COOKIE, cookieOptions);
      throw errors.unauthorized('Your session has ended. Log in again.');
    }
    await startSession(req, res, user, 200);
  });

  router.post('/logout', async (req, res) => {
    const presented = readCookie(req, REFRESH_COOKIE);
    if (presented) {
      const record = await repos.refreshTokens.findByHash(tokens.hashRefreshToken(presented));
      if (record) await repos.refreshTokens.revoke(record.id);
    }
    res.clearCookie(REFRESH_COOKIE, cookieOptions);
    res.status(204).end();
  });

  return router;
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) return decodeURIComponent(part.slice(separator + 1).trim());
  }
  return null;
}
