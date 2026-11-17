import { ERROR_CODES, type ApiErrorBody, type AuthResult } from '@neon-arena/shared';
import { ApiError, type Api } from './types';

interface HttpApiOptions {
  baseUrl: string;
  fetchFn?: typeof fetch;
  /** Called when the session cannot be refreshed, so the app can send the player to the login screen. */
  onSessionExpired?: () => void;
}

/**
 * REST client for the real API.
 *
 * Token handling:
 * - The access token lives in this closure only. It is never written to localStorage,
 *   so a script injected into the page cannot read it from storage.
 * - The refresh token is an httpOnly cookie the browser sends by itself
 *   (credentials: 'include'); JavaScript cannot read it at all.
 * - On a 401 the client refreshes once and repeats the original request.
 *   Several requests failing at the same moment share one refresh call.
 */
export function createHttpApi(options: HttpApiOptions): Api {
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  let accessToken: string | null = null;
  let refreshInFlight: Promise<AuthResult | null> | null = null;

  async function send(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    try {
      return await fetchFn(options.baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'include',
      });
    } catch {
      throw new ApiError(ERROR_CODES.NETWORK_ERROR, 'Cannot reach the server. Check your connection and try again.');
    }
  }

  async function toError(response: Response): Promise<ApiError> {
    let parsed: Partial<ApiErrorBody> | null = null;
    try {
      parsed = (await response.json()) as Partial<ApiErrorBody>;
    } catch {
      // Not JSON (for example an HTML error page from a proxy). Fall through to the generic message.
    }
    const error = parsed?.error;
    return new ApiError(
      error?.code ?? ERROR_CODES.INTERNAL_ERROR,
      error?.message ?? `The server returned an error (${response.status}).`,
      response.status,
      error?.details ?? [],
      error?.requestId ?? response.headers.get('X-Request-Id') ?? undefined,
    );
  }

  function refresh(): Promise<AuthResult | null> {
    refreshInFlight ??= (async () => {
      try {
        const response = await send('POST', '/auth/refresh');
        if (!response.ok) {
          accessToken = null;
          return null;
        }
        const result = (await response.json()) as AuthResult;
        accessToken = result.accessToken;
        return result;
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  async function request<T>(method: string, path: string, body?: unknown, allowRefresh = true): Promise<T> {
    let response = await send(method, path, body);

    if (response.status === 401 && allowRefresh) {
      const refreshed = await refresh();
      if (!refreshed) {
        options.onSessionExpired?.();
        throw new ApiError(ERROR_CODES.UNAUTHORIZED, 'Your session has ended. Log in again.', 401);
      }
      response = await send(method, path, body);
    }

    if (!response.ok) throw await toError(response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async function authenticate(path: string, body: unknown): Promise<AuthResult> {
    // A 401 here means wrong credentials, not an expired token, so do not try to refresh.
    const result = await request<AuthResult>('POST', path, body, false);
    accessToken = result.accessToken;
    return result;
  }

  return {
    register: (input) => authenticate('/auth/register', input),
    login: (input) => authenticate('/auth/login', input),
    restoreSession: async () => {
      // Awaited before returning so a network failure becomes "not logged in", not a crash on page load.
      try {
        return await refresh();
      } catch {
        return null;
      }
    },
    logout: async () => {
      try {
        await request<void>('POST', '/auth/logout', undefined, false);
      } finally {
        accessToken = null;
      }
    },

    getMe: () => request('GET', '/users/me'),
    updateMe: (patch) => request('PATCH', '/users/me', patch),
    getUser: (id) => request('GET', `/users/${encodeURIComponent(id)}`),
    getStats: (userId) => request('GET', `/users/${encodeURIComponent(userId)}/stats`),

    listMatches: (cursor) =>
      request('GET', `/matches?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
    getMatch: (id) => request('GET', `/matches/${encodeURIComponent(id)}`),

    getLeaderboard: (limit = 50, offset = 0) => request('GET', `/leaderboard?limit=${limit}&offset=${offset}`),

    createRoom: (maxPlayers, game = 'battle') => request('POST', '/rooms', { maxPlayers, game }),
    joinRoom: (code) => request('POST', `/rooms/${encodeURIComponent(code)}/join`),
    getRoom: (code) => request('GET', `/rooms/${encodeURIComponent(code)}`),

    getAccessToken: async () => {
      if (accessToken) return accessToken;
      try {
        return (await refresh())?.accessToken ?? null;
      } catch {
        return null;
      }
    },
  };
}
