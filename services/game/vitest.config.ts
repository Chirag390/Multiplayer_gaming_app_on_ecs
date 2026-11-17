import { defineConfig } from 'vitest/config';

/*
  npm test           one process, in memory: needs nothing running
  npm run test:pg    adds the tests that need Redis and PostgreSQL: two game servers
                     sharing a room (src/test/cluster.test.ts) and result storage
*/
const LOCAL = {
  TEST_DATABASE_URL: 'postgres://neon:neon-local-only@localhost:5432/neon_arena_test',
  // Database 14, so the game tests never touch the API tests' database (15) or real data (0).
  TEST_REDIS_URL: 'redis://localhost:6379/14',
};

export default defineConfig(({ mode }) => {
  const external = mode === 'pg';
  return {
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
      testTimeout: 20_000,
      env: external
        ? {
            TEST_DATABASE_URL: process.env.TEST_DATABASE_URL || LOCAL.TEST_DATABASE_URL,
            TEST_REDIS_URL: process.env.TEST_REDIS_URL || LOCAL.TEST_REDIS_URL,
          }
        : {},
      fileParallelism: !external,
    },
  };
});
