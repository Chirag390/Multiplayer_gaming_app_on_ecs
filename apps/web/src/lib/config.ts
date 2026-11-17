import { GAME } from '@neon-arena/shared';

/**
 * Build-time configuration. Vite replaces import.meta.env.* with literal values
 * when it builds the bundle, so these are fixed per build, not per server.
 * That is why the same static files cannot be "reconfigured" after deployment
 * and why nothing secret may ever go in a VITE_ variable.
 */
const env = import.meta.env;

const practiceSeconds = Number(env.VITE_PRACTICE_MATCH_SECONDS);

export const config = {
  useMockApi: (env.VITE_USE_MOCK_API ?? 'true') !== 'false',
  apiBaseUrl: env.VITE_API_BASE_URL || '/api/v1',
  socketPath: env.VITE_SOCKET_PATH || '/socket.io',
  matchSeconds:
    Number.isFinite(practiceSeconds) && practiceSeconds > 0 ? practiceSeconds : GAME.MATCH_DURATION_SECONDS,
} as const;
