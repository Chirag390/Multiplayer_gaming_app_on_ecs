import { describe, expect, it, vi } from 'vitest';
import { createHttpApi } from './http';
import { ApiError } from './types';

const USER = {
  id: 'u1',
  username: 'vex',
  displayName: 'vex',
  avatarColor: '#3df0ff',
  email: 'vex@example.com',
  createdAt: '2026-01-01T00:00:00.000Z',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function setup(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  });
  const onSessionExpired = vi.fn();
  const api = createHttpApi({ baseUrl: '/api/v1', fetchFn: fetchFn as unknown as typeof fetch, onSessionExpired });
  return { api, calls, onSessionExpired };
}

function authHeader(init: RequestInit): string | undefined {
  return (init.headers as Record<string, string>).Authorization;
}

describe('http api client', () => {
  it('sends the access token after login and always includes cookies', async () => {
    const { api, calls } = setup((url) =>
      url.endsWith('/auth/login') ? json(200, { user: USER, accessToken: 'token-1' }) : json(200, USER),
    );
    await api.login({ identifier: 'vex', password: 'pw' });
    await api.getMe();

    expect(authHeader(calls[0]!.init)).toBeUndefined();
    expect(authHeader(calls[1]!.init)).toBe('Bearer token-1');
    expect(calls.every((c) => c.init.credentials === 'include')).toBe(true);
  });

  it('refreshes once on a 401 and repeats the request with the new token', async () => {
    let meCalls = 0;
    const { api, calls } = setup((url) => {
      if (url.endsWith('/auth/login')) return json(200, { user: USER, accessToken: 'old' });
      if (url.endsWith('/auth/refresh')) return json(200, { user: USER, accessToken: 'new' });
      meCalls += 1;
      return meCalls === 1 ? json(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } }) : json(200, USER);
    });
    await api.login({ identifier: 'vex', password: 'pw' });
    const me = await api.getMe();

    expect(me.username).toBe('vex');
    expect(calls.map((c) => c.url.replace('/api/v1', ''))).toEqual([
      '/auth/login',
      '/users/me',
      '/auth/refresh',
      '/users/me',
    ]);
    expect(authHeader(calls[3]!.init)).toBe('Bearer new');
  });

  it('shares one refresh between requests that fail at the same time', async () => {
    let refreshed = false;
    const { api, calls } = setup(async (url) => {
      if (url.endsWith('/auth/refresh')) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        refreshed = true;
        return json(200, { user: USER, accessToken: 'new' });
      }
      return refreshed ? json(200, USER) : json(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } });
    });
    await Promise.all([api.getMe(), api.getMe(), api.getMe()]);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('reports an expired session when the refresh is rejected', async () => {
    const { api, onSessionExpired } = setup(() => json(401, { error: { code: 'UNAUTHORIZED', message: 'nope' } }));
    await expect(api.getMe()).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it('does not try to refresh when login itself is rejected', async () => {
    const { api, calls } = setup(() =>
      json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email, username or password.' } }),
    );
    await expect(api.login({ identifier: 'vex', password: 'bad' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(calls).toHaveLength(1);
  });

  it('turns the error body into an ApiError with field details and the request id', async () => {
    const { api } = setup(() =>
      json(400, {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Some fields need fixing.',
          requestId: 'req-42',
          details: [{ path: 'username', message: 'Too short' }],
        },
      }),
    );
    const error = await api.register({ username: 'a', email: 'a@b.co', password: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, requestId: 'req-42', details: [{ path: 'username' }] });
  });

  it('turns a network failure into NETWORK_ERROR instead of a raw exception', async () => {
    const { api } = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(api.getLeaderboard()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('treats a failed refresh on page load as "not logged in"', async () => {
    const { api } = setup(() => json(401, { error: { code: 'UNAUTHORIZED', message: 'no cookie' } }));
    await expect(api.restoreSession()).resolves.toBeNull();
  });
});

describe('access token for the game server', () => {
  it('reuses the token in memory, and refreshes when there is none', async () => {
    const { api, calls } = setup((url) =>
      url.endsWith('/auth/login') ? json(200, { user: USER, accessToken: 'from-login' }) : json(200, { user: USER, accessToken: 'from-refresh' }),
    );
    expect(await api.getAccessToken!()).toBe('from-refresh');
    await api.login({ identifier: 'vex', password: 'pw' });
    expect(await api.getAccessToken!()).toBe('from-login');
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('is null when the session cannot be restored', async () => {
    const { api } = setup(() => json(401, { error: { code: 'UNAUTHORIZED', message: 'no cookie' } }));
    expect(await api.getAccessToken!()).toBeNull();
  });

  it('never reports game results itself: the game server does that', () => {
    const { api } = setup(() => json(200, {}));
    expect(api.recordLocalMatch).toBeUndefined();
  });
});
