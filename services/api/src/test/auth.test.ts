import { SignJWT } from 'jose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { bearer, makeApp, PASSWORD, register, TEST_SECRET } from './helpers';

const NEW_USER = { username: 'vex', email: 'vex@example.com', password: PASSWORD };

function refreshCookie(response: request.Response): string {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((c) => c.startsWith('na_refresh=')) ?? '';
}

describe('POST /auth/register', () => {
  it('creates the account and returns the user with an access token', async () => {
    const { app } = await makeApp();
    const response = await request(app).post('/api/v1/auth/register').send(NEW_USER).expect(201);
    expect(response.body.user).toMatchObject({ username: 'vex', email: 'vex@example.com', displayName: 'vex' });
    expect(response.body.accessToken).toEqual(expect.any(String));
    expect(JSON.stringify(response.body)).not.toMatch(/password/i);
  });

  it('sets the refresh token as an httpOnly, SameSite=Strict cookie scoped to the auth path', async () => {
    const { app } = await makeApp();
    const response = await request(app).post('/api/v1/auth/register').send(NEW_USER).expect(201);
    const cookie = refreshCookie(response);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).not.toMatch(/Secure/); // off outside production so http://localhost works
  });

  it('marks the cookie Secure in production', async () => {
    const { app } = await makeApp({ NODE_ENV: 'production', DATABASE_URL: 'postgres://unused/neon_arena', REDIS_URL: 'redis://unused' });
    const response = await request(app).post('/api/v1/auth/register').send(NEW_USER).expect(201);
    expect(refreshCookie(response)).toMatch(/Secure/);
  });

  it('stores an argon2id hash, never the password', async () => {
    const { app, repos } = await makeApp();
    await request(app).post('/api/v1/auth/register').send(NEW_USER).expect(201);
    const stored = await repos.users.findByUsername('vex');
    expect(stored!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored!.passwordHash).not.toContain(PASSWORD);
  });

  it('rejects a taken username or email with 409, whatever the letter case', async () => {
    const { app } = await makeApp();
    await request(app).post('/api/v1/auth/register').send(NEW_USER).expect(201);

    const sameName = await request(app)
      .post('/api/v1/auth/register')
      .send({ ...NEW_USER, username: 'VEX', email: 'other@example.com' })
      .expect(409);
    expect(sameName.body.error).toMatchObject({ code: 'USERNAME_TAKEN', details: [{ path: 'username' }] });

    const sameEmail = await request(app)
      .post('/api/v1/auth/register')
      .send({ ...NEW_USER, username: 'other', email: 'VEX@Example.com' })
      .expect(409);
    expect(sameEmail.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('returns one detail per invalid field', async () => {
    const { app } = await makeApp();
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send({ username: 'a!', email: 'nope', password: 'short' })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'email',
      'password',
      'username',
    ]);
  });
});

describe('POST /auth/login', () => {
  it('accepts the username or the email', async () => {
    const { app } = await makeApp();
    await register(app, 'vex');
    await request(app).post('/api/v1/auth/login').send({ identifier: 'vex', password: PASSWORD }).expect(200);
    await request(app).post('/api/v1/auth/login').send({ identifier: 'VEX@example.com', password: PASSWORD }).expect(200);
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    const { app } = await makeApp();
    await register(app, 'vex');
    const wrongPassword = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'vex', password: 'not-the-password' })
      .expect(401);
    const unknownUser = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'nobody', password: 'not-the-password' })
      .expect(401);
    // Identical apart from the per-request id.
    const first = { ...wrongPassword.body.error, requestId: null };
    const second = { ...unknownUser.body.error, requestId: null };
    expect(first).toEqual(second);
    expect(first.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('access tokens', () => {
  it('are required on protected routes', async () => {
    const { app } = await makeApp();
    const response = await request(app).get('/api/v1/users/me').expect(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('let the owner read their own profile', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    const response = await request(app).get('/api/v1/users/me').set(...bearer(vex.token)).expect(200);
    expect(response.body).toMatchObject({ id: vex.id, email: 'vex@example.com' });
  });

  async function forged(claims: Record<string, unknown>, options: { secret?: string; expiresIn?: string } = {}) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('some-user')
      .setIssuer('neon-arena-api')
      .setAudience('neon-arena')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(options.expiresIn ?? '1h')
      .sign(new TextEncoder().encode(options.secret ?? TEST_SECRET));
  }

  it('are rejected when garbage, expired, or signed with another key', async () => {
    const { app } = await makeApp();
    const cases = [
      'not-a-token',
      await forged({ typ: 'access', username: 'x' }, { expiresIn: '-1s' }),
      await forged({ typ: 'access', username: 'x' }, { secret: 'a-different-secret-of-sufficient-length-000' }),
      // An unsigned token claiming alg "none": the classic JWT forgery.
      `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"x","typ":"access","username":"x"}').toString('base64url')}.`,
    ];
    for (const token of cases) {
      await request(app).get('/api/v1/users/me').set(...bearer(token)).expect(401);
    }
  });

  it('cannot be replaced by a room ticket, even though both are signed with the same key', async () => {
    const { app, tokens } = await makeApp();
    const vex = await register(app, 'vex');
    const ticket = await tokens.signRoomTicket({
      userId: vex.id,
      room: 'ABC234',
      game: 'battle',
      host: true,
      maxPlayers: 8,
      name: 'vex',
      color: '#3df0ff',
    });
    await request(app).get('/api/v1/users/me').set(...bearer(ticket)).expect(401);
    expect(await tokens.verifyRoomTicket(vex.token)).toBeNull();
  });
});

describe('POST /auth/refresh', () => {
  it('issues a new access token and a new refresh cookie', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    const response = await vex.agent.post('/api/v1/auth/refresh').expect(200);
    expect(response.body.user.id).toBe(vex.id);
    expect(refreshCookie(response)).toMatch(/^na_refresh=/);
    await request(app).get('/api/v1/users/me').set(...bearer(response.body.accessToken)).expect(200);
  });

  it('fails without a cookie', async () => {
    const { app } = await makeApp();
    await request(app).post('/api/v1/auth/refresh').expect(401);
  });

  it('treats a refresh token used twice as stolen and ends every session for the account', async () => {
    const { app } = await makeApp();
    const agent = request.agent(app);
    const registered = await agent.post('/api/v1/auth/register').send(NEW_USER).expect(201);
    const original = refreshCookie(registered).split(';')[0]!;

    await agent.post('/api/v1/auth/refresh').expect(200); // the browser rotates normally

    // Someone replays the original, already-used token.
    await request(app).post('/api/v1/auth/refresh').set('Cookie', original).expect(401);

    // The legitimate browser's current token is now revoked as well.
    await agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('rejects an expired refresh token', async () => {
    const { app, repos, tokens } = await makeApp();
    const vex = await register(app, 'vex');
    const stale = tokens.newRefreshToken();
    await repos.refreshTokens.create({
      userId: vex.id,
      tokenHash: stale.hash,
      expiresAt: new Date(Date.now() - 1000),
      userAgent: 'test',
    });
    await request(app).post('/api/v1/auth/refresh').set('Cookie', `na_refresh=${stale.token}`).expect(401);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the refresh token and clears the cookie', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    const response = await vex.agent.post('/api/v1/auth/logout').expect(204);
    expect(refreshCookie(response)).toMatch(/^na_refresh=;/);
    await vex.agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('succeeds even with no session, so logging out twice is harmless', async () => {
    const { app } = await makeApp();
    await request(app).post('/api/v1/auth/logout').expect(204);
  });
});
