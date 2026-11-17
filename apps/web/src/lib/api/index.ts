import { config } from '../config';
import { browserStore } from '../storage';
import { createHttpApi } from './http';
import { createMockApi } from './mock';
import type { Api } from './types';

type Listener = () => void;
const sessionExpiredListeners = new Set<Listener>();

/** The auth provider subscribes to this so an expired session sends the player to the login screen. */
export function onSessionExpired(listener: Listener): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

/**
 * The single switch between the mock backend and the real one.
 * VITE_USE_MOCK_API=true (the default) needs no backend. Set it to false in
 * apps/web/.env.local to use the API service from Phase 3.
 */
export const api: Api = config.useMockApi
  ? createMockApi({ store: browserStore() })
  : createHttpApi({
      baseUrl: config.apiBaseUrl,
      onSessionExpired: () => sessionExpiredListeners.forEach((listener) => listener()),
    });

export { ApiError } from './types';
export type { Api, LocalMatchReport } from './types';
