import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { NewMatch } from '../repos/types';
import { bearer, makeApp, recordMatch, register, type Session } from './helpers';

describe('operations', () => {
  it('answers /health without authentication or dependencies', async () => {
    const { app } = await makeApp();
    const response = await request(app).get('/health').expect(200);
    expect(response.body.status).toBe('ok');
  });

  it('reports readiness per dependency, and 503 when one is down', async () => {
    const healthy = await makeApp();
    const ready = await request(healthy.app).get('/ready').expect(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.dependencies.length).toBeGreaterThan(0);
    expect(ready.body.dependencies.every((d: { ok: boolean }) => d.ok)).toBe(true);

    const broken = await makeApp({}, { health: async () => [{ name: 'postgres', ok: false, detail: 'connection refused' }] });
    const notReady = await request(broken.app).get('/ready').expect(503);
    expect(notReady.body).toMatchObject({ status: 'not_ready', dependencies: [{ name: 'postgres', ok: false }] });
    // Liveness is unaffected: a struggling database must not get healthy containers killed.
    await request(broken.app).get('/health').expect(200);
  });
});

describe('metrics', () => {
  it('serves Prometheus text on /metrics and counts requests', async () => {
    const { app } = await makeApp();
    await request(app).get('/api/v1/leaderboard').expect(200);

    const response = await request(app).get('/metrics').expect(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.text).toContain('api_requests_total');
    expect(response.text).toContain('api_request_duration_ms');
    expect(response.text).toMatch(/api_requests_total\{[^}]*route="\/api\/v1\/leaderboard"[^}]*\} 1/);
  });
});

describe('every response', () => {
  it('carries security headers and does not advertise Express', async () => {
    const { app } = await makeApp();
    const response = await request(app).get('/api/v1/leaderboard').expect(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBeDefined();
    expect(response.headers['content-security-policy']).toBeDefined();
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('gets a request id: the caller\'s if it is well-formed, a fresh one otherwise', async () => {
    const { app } = await makeApp();
    const generated = await request(app).get('/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const echoed = await request(app).get('/health').set('X-Request-Id', 'trace-abc-12345');
    expect(echoed.headers['x-request-id']).toBe('trace-abc-12345');

    const replaced = await request(app).get('/health').set('X-Request-Id', 'bad id with spaces\tand tabs');
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('errors', () => {
  it('uses the contract shape, with the request id, for an unknown route', async () => {
    const { app } = await makeApp();
    const response = await request(app).get('/api/v1/nope').expect(404);
    expect(response.body.error).toMatchObject({ code: 'NOT_FOUND', details: [] });
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('answers 400 for malformed JSON and 413 for an oversized body', async () => {
    const { app } = await makeApp();
    const malformed = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"identifier": ')
      .expect(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');

    const huge = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'x'.repeat(20_000), password: 'y' })
      .expect(413);
    expect(huge.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('hides the detail of an unexpected failure from the client', async () => {
    const base = await makeApp();
    const { app } = await makeApp(
      {},
      {
        matches: {
          ...base.repos.matches,
          leaderboard: async () => {
            throw new Error('connection to 10.20.20.15:5432 refused');
          },
        },
      },
    );
    const response = await request(app).get('/api/v1/leaderboard').expect(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('10.20.20.15');
    expect(response.body.error.requestId).toEqual(expect.any(String));
  });
});

describe('users', () => {
  it('updates the caller\'s own profile and validates the patch', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    const updated = await request(app)
      .patch('/api/v1/users/me')
      .set(...bearer(vex.token))
      .send({ displayName: 'Vex Prime', avatarColor: '#f7ff3c' })
      .expect(200);
    expect(updated.body).toMatchObject({ displayName: 'Vex Prime', avatarColor: '#f7ff3c' });

    await request(app).patch('/api/v1/users/me').set(...bearer(vex.token)).send({ avatarColor: 'red' }).expect(400);
    await request(app).patch('/api/v1/users/me').send({ displayName: 'Nobody' }).expect(401);
  });

  it('shows other players a public profile with no email', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    const response = await request(app).get(`/api/v1/users/${vex.id}`).expect(200);
    expect(response.body).toMatchObject({ id: vex.id, username: 'vex' });
    expect(response.body.email).toBeUndefined();
    await request(app).get('/api/v1/users/does-not-exist').expect(404);
  });

  it('reports empty statistics and no rank before the first game', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    const response = await request(app).get(`/api/v1/users/${vex.id}/stats`).expect(200);
    expect(response.body).toMatchObject({ matchesPlayed: 0, wins: 0, totalScore: 0, winRate: 0, kdRatio: 0, rank: null });
  });
});

describe('rooms', () => {
  it('creates a battle room, and refuses a game that does not exist', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    const battle = await request(app).post('/api/v1/rooms').set(...bearer(vex.token)).send({}).expect(201);
    expect(battle.body).toMatchObject({ game: 'battle', maxPlayers: 8, isHost: true });
    expect(battle.body.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    const small = await request(app)
      .post('/api/v1/rooms')
      .set(...bearer(vex.token))
      .send({ game: 'battle', maxPlayers: 4 })
      .expect(201);
    expect(small.body).toMatchObject({ game: 'battle', maxPlayers: 4 });
    // The race mode was removed: asking for it is a validation error, not a silent battle.
    await request(app).post('/api/v1/rooms').set(...bearer(vex.token)).send({ game: 'race' }).expect(400);

    const info = await request(app).get(`/api/v1/rooms/${small.body.code}`).set(...bearer(vex.token)).expect(200);
    expect(info.body).toMatchObject({ game: 'battle', status: 'lobby', playerCount: 1, hostId: vex.id });
  });

  it('validates input and requires login', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    await request(app).post('/api/v1/rooms').set(...bearer(vex.token)).send({ maxPlayers: 9 }).expect(400);
    await request(app).post('/api/v1/rooms').set(...bearer(vex.token)).send({ game: 'chess' }).expect(400);
    await request(app).post('/api/v1/rooms').send({}).expect(401);
    await request(app).get('/api/v1/rooms/ABC234').expect(401);
  });

  it('lets a second player join by code, typed in any case, and issues a ticket that names them', async () => {
    const { app, tokens } = await makeApp();
    const host = await register(app, 'host');
    const guest = await register(app, 'guest');
    const room = await request(app).post('/api/v1/rooms').set(...bearer(host.token)).send({}).expect(201);

    const joined = await request(app)
      .post(`/api/v1/rooms/${room.body.code.toLowerCase()}/join`)
      .set(...bearer(guest.token))
      .expect(200);
    expect(joined.body).toMatchObject({ code: room.body.code, game: 'battle', isHost: false });

    const claims = await tokens.verifyRoomTicket(joined.body.roomTicket);
    expect(claims).toEqual({
      userId: guest.id,
      room: room.body.code,
      game: 'battle',
      host: false,
      maxPlayers: 8,
      name: 'guest',
      color: '#3df0ff',
    });

    const hostAgain = await request(app).post(`/api/v1/rooms/${room.body.code}/join`).set(...bearer(host.token)).expect(200);
    expect(hostAgain.body.isHost).toBe(true);

    const info = await request(app).get(`/api/v1/rooms/${room.body.code}`).set(...bearer(guest.token)).expect(200);
    expect(info.body.playerCount).toBe(2);
  });

  it('answers 404 for an unknown code, 400 for a malformed one, and 409 when the room is full', async () => {
    const { app } = await makeApp();
    const host = await register(app, 'host');
    const second = await register(app, 'second');
    const third = await register(app, 'third');

    const missing = await request(app).post('/api/v1/rooms/ZZZZZZ/join').set(...bearer(host.token)).expect(404);
    expect(missing.body.error.code).toBe('ROOM_NOT_FOUND');
    await request(app).post('/api/v1/rooms/nope/join').set(...bearer(host.token)).expect(400);

    const room = await request(app).post('/api/v1/rooms').set(...bearer(host.token)).send({ maxPlayers: 2 }).expect(201);
    await request(app).post(`/api/v1/rooms/${room.body.code}/join`).set(...bearer(second.token)).expect(200);
    const full = await request(app).post(`/api/v1/rooms/${room.body.code}/join`).set(...bearer(third.token)).expect(409);
    expect(full.body.error.code).toBe('ROOM_FULL');
    // Someone already inside can ask for a fresh ticket even though the room is full.
    await request(app).post(`/api/v1/rooms/${room.body.code}/join`).set(...bearer(second.token)).expect(200);
  });
});

/** A finished battle that `me` won against `rival`, as the game server would store it. */
function battleReport(me: Session, rival: Session, score: number, name = 'vex'): NewMatch {
  return {
    game: 'battle',
    roomCode: 'ABC234',
    startedAt: new Date(Date.now() - 180_000),
    endedAt: new Date(),
    durationSeconds: 180,
    endedReason: 'timer',
    players: [
      { userId: me.id, displayName: name, avatarColor: '#3df0ff', eliminations: score / 100, deaths: 2, score, placement: 1 },
      { userId: rival.id, displayName: 'Pixel', avatarColor: '#ff3d9a', eliminations: 1, deaths: 5, score: 100, placement: 2 },
    ],
  };
}

describe('match history, statistics and leaderboard', () => {
  it('turns a recorded battle into history, statistics and a leaderboard place', async () => {
    const { app, repos } = await makeApp();
    const vex = await register(app, 'vex');
    const pixel = await register(app, 'pixel');
    await recordMatch(repos, battleReport(vex, pixel, 700));

    const history = await request(app).get('/api/v1/matches').set(...bearer(vex.token)).expect(200);
    expect(history.body.items).toHaveLength(1);
    expect(history.body.items[0]).toMatchObject({
      game: 'battle',
      playerCount: 2,
      winnerUserId: vex.id,
      winnerName: 'vex',
      me: { score: 700, placement: 1 },
    });

    const detail = await request(app)
      .get(`/api/v1/matches/${history.body.items[0].id}`)
      .set(...bearer(vex.token))
      .expect(200);
    expect(detail.body.players.map((p: { placement: number }) => p.placement)).toEqual([1, 2]);

    const stats = await request(app).get(`/api/v1/users/${vex.id}/stats`).expect(200);
    expect(stats.body).toMatchObject({ matchesPlayed: 1, wins: 1, eliminations: 7, deaths: 2, totalScore: 700, rank: 1 });
    expect(stats.body.kdRatio).toBeCloseTo(3.5);

    const board = await request(app).get('/api/v1/leaderboard').expect(200);
    expect(board.body).toMatchObject({
      total: 2,
      items: [
        { rank: 1, userId: vex.id, totalScore: 700 },
        { rank: 2, userId: pixel.id, totalScore: 100 },
      ],
    });
  });

  it('ranks players by lifetime score', async () => {
    const { app, repos } = await makeApp();
    const low = await register(app, 'low');
    const high = await register(app, 'high');
    // Each is the other's opponent once, so the totals are low 300 + 100 and high 900 + 100.
    await recordMatch(repos, battleReport(low, high, 300, 'low'));
    await recordMatch(repos, battleReport(high, low, 900, 'high'));

    const board = await request(app).get('/api/v1/leaderboard?limit=1').expect(200);
    expect(board.body).toMatchObject({ total: 2, items: [{ rank: 1, displayName: 'high' }] });
    const second = await request(app).get('/api/v1/leaderboard?limit=1&offset=1').expect(200);
    expect(second.body.items[0]).toMatchObject({ rank: 2, displayName: 'low' });
    await request(app).get('/api/v1/leaderboard?limit=500').expect(400);
  });

  it('pages through history newest first with a cursor', async () => {
    const { app, repos } = await makeApp();
    const vex = await register(app, 'vex');
    const pixel = await register(app, 'pixel');
    for (const score of [100, 200, 300]) {
      await recordMatch(repos, battleReport(vex, pixel, score));
      await new Promise((resolve) => setTimeout(resolve, 5)); // distinct end times
    }
    const first = await request(app).get('/api/v1/matches?limit=2').set(...bearer(vex.token)).expect(200);
    expect(first.body.items.map((m: { me: { score: number } }) => m.me.score)).toEqual([300, 200]);
    expect(first.body.nextCursor).toEqual(expect.any(String));

    const rest = await request(app)
      .get(`/api/v1/matches?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`)
      .set(...bearer(vex.token))
      .expect(200);
    expect(rest.body.items.map((m: { me: { score: number } }) => m.me.score)).toEqual([100]);
    expect(rest.body.nextCursor).toBeNull();
  });

  it('hides a match from a player who was not in it', async () => {
    const { app, repos } = await makeApp();
    const vex = await register(app, 'vex');
    const pixel = await register(app, 'pixel');
    const other = await register(app, 'other');
    const created = await recordMatch(repos, battleReport(vex, pixel, 100));
    await request(app).get(`/api/v1/matches/${created.id}`).set(...bearer(other.token)).expect(404);
    const mine = await request(app).get('/api/v1/matches').set(...bearer(other.token)).expect(200);
    expect(mine.body.items).toEqual([]);
    // An id that is not even a UUID is simply not found, never a database error.
    await request(app).get('/api/v1/matches/not-a-real-id').set(...bearer(vex.token)).expect(404);
  });
});

describe('no internal endpoints', () => {
  it('has no route that writes matches: since Phase 5 the game server writes to PostgreSQL itself', async () => {
    const { app } = await makeApp();
    const vex = await register(app, 'vex');
    await request(app).post('/internal/matches').send({}).expect(404);
    await request(app).post('/api/v1/internal/matches').set(...bearer(vex.token)).send({}).expect(404);
    await request(app).post('/api/v1/dev/matches').set(...bearer(vex.token)).send({}).expect(404);
  });
});

describe('rate limiting', () => {
  it('stops repeated login attempts with 429 and says when to retry', async () => {
    const { app } = await makeApp({ RATE_LIMIT_AUTH_PER_MIN: '3' });
    const attempt = () => request(app).post('/api/v1/auth/login').send({ identifier: 'vex', password: 'wrong-password' });
    for (let i = 0; i < 3; i++) await attempt().expect(401);
    const blocked = await attempt().expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts each logged-in player separately', async () => {
    const { app } = await makeApp({ RATE_LIMIT_API_PER_MIN: '2' });
    const busy = await register(app, 'busy');
    const quiet = await register(app, 'quiet');
    await request(app).get('/api/v1/users/me').set(...bearer(busy.token)).expect(200);
    await request(app).get('/api/v1/users/me').set(...bearer(busy.token)).expect(200);
    await request(app).get('/api/v1/users/me').set(...bearer(busy.token)).expect(429);
    await request(app).get('/api/v1/users/me').set(...bearer(quiet.token)).expect(200);
  });

  it('only sees real client addresses when TRUST_PROXY matches the proxies in front of it', async () => {
    const login = (app: Parameters<typeof request>[0], address: string) =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', address)
        .send({ identifier: 'nobody', password: 'wrong-password' });

    // Behind one proxy and configured for it: two players, two budgets.
    const correct = await makeApp({ RATE_LIMIT_AUTH_PER_MIN: '1', TRUST_PROXY: '1' });
    await login(correct.app, '203.0.113.10').expect(401);
    await login(correct.app, '203.0.113.20').expect(401);

    // The classic production bug: the proxy is not trusted, so every request appears to
    // come from the load balancer and all players share one budget.
    const misconfigured = await makeApp({ RATE_LIMIT_AUTH_PER_MIN: '1', TRUST_PROXY: '0' });
    await login(misconfigured.app, '203.0.113.10').expect(401);
    await login(misconfigured.app, '203.0.113.20').expect(429);
  });
});

describe('logging', () => {
  function capture() {
    const lines: Record<string, unknown>[] = [];
    const logger = pino({ level: 'info' }, { write: (text: string) => void lines.push(JSON.parse(text)) });
    return { lines, logger };
  }

  it('writes one JSON line per request carrying the same id the client received', async () => {
    const { lines, logger } = capture();
    const { app } = await makeApp({}, {}, logger);
    const response = await request(app).get('/api/v1/users/me').expect(401);
    const line = lines.find((l) => l.msg === 'request completed');
    expect(line).toMatchObject({
      requestId: response.headers['x-request-id'],
      req: { method: 'GET', url: '/api/v1/users/me' },
      res: { statusCode: 401 },
    });
  });

  it('does not log health checks, and never logs passwords or tokens', async () => {
    const { lines, logger } = capture();
    const { app } = await makeApp({}, {}, logger);
    await request(app).get('/health').expect(200);
    expect(lines).toHaveLength(0);

    const vex = await register(app, 'vex');
    await request(app).get('/api/v1/users/me').set(...bearer(vex.token)).expect(200);
    const everything = JSON.stringify(lines);
    expect(lines.length).toBeGreaterThan(0);
    expect(everything).not.toContain('correct-horse-battery');
    expect(everything).not.toContain(vex.token);
  });

  it('logs the full error for an unexpected failure, with the request id, while the client sees none of it', async () => {
    const { lines, logger } = capture();
    const base = await makeApp();
    const { app } = await makeApp(
      {},
      {
        matches: {
          ...base.repos.matches,
          leaderboard: async () => {
            throw new Error('connection to 10.20.20.15:5432 refused');
          },
        },
      },
      logger,
    );
    const response = await request(app).get('/api/v1/leaderboard').expect(500);
    const line = lines.find((l) => l.msg === 'unhandled error') as { err: { message: string }; requestId: string };
    expect(line.err.message).toContain('10.20.20.15');
    expect(line.requestId).toBe(response.body.error.requestId);
  });
});
