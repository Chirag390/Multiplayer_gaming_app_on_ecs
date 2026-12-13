import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { localCluster } from '../cluster';
import { loadConfig } from '../config';
import { createGameServer } from '../server';
import { createTokenVerifier } from '../tokens';
import { act, next, startServer, type Harness } from './helpers';

let harness: Harness;
afterEach(async () => {
  await harness?.stop();
});

describe('metrics', () => {
  it('serves Prometheus text on /metrics with the game series', async () => {
    harness = await startServer();
    const response = await fetch(`${harness.url}/metrics`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    const body = await response.text();
    expect(body).toContain('game_tick_duration_ms');
    expect(body).toContain('game_rooms');
    expect(body).toContain('game_matches_total');
  });

  it('counts a finished match', async () => {
    harness = await startServer({ MATCH_DURATION_SECONDS: '1' });
    const host = await harness.seat('host', 'ABC234', { host: true });
    await harness.seat('guest', 'ABC234');
    const ended = next(host, 'match:end');
    await act(host, 'match:start');
    await ended;

    await expect
      .poll(async () => (await (await fetch(`${harness.url}/metrics`)).text()).match(/game_matches_total (\d+)/)?.[1])
      .toBe('1');
  });

  it('is 404 when the server was built without metrics', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      GAME_PORT: '0',
      JWT_ACCESS_SECRET: 'test-secret-that-is-comfortably-longer-than-32-characters',
      DATA_STORE: 'memory',
    });
    const bare = createGameServer({
      config,
      logger: pino({ level: 'silent' }),
      tokens: createTokenVerifier(config.jwtAccessSecret),
      results: { record: async () => undefined },
      cluster: localCluster(),
    });
    await new Promise<void>((resolve) => bare.httpServer.listen(0, resolve));
    const address = bare.httpServer.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const response = await fetch(`http://127.0.0.1:${address.port}/metrics`);
    expect(response.status).toBe(404);
    await bare.close();
  });
});