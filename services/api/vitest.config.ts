import { defineConfig } from 'vitest/config';

/*
  npm test           in-memory repositories: needs nothing running
  npm run test:pg    the same tests against PostgreSQL and Redis (vitest --mode pg)

  --mode works the same in every shell, Windows cmd included, which setting an
  environment variable inside an npm script does not.
*/
const LOCAL_TEST_DATABASE = 'postgres://neon:neon-local-only@localhost:5432/neon_arena_test';

export default defineConfig(({ mode }) => {
  const usingPostgres = mode === 'pg' || Boolean(process.env.TEST_DATABASE_URL);
  return {
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
      setupFiles: ['src/test/setup.ts'],
      env: usingPostgres ? { TEST_DATABASE_URL: process.env.TEST_DATABASE_URL || LOCAL_TEST_DATABASE } : {},
      // Password hashing is deliberately slow; give tests that register several users room to run.
      testTimeout: 20_000,
      // Against a real database every file shares the same tables, so files run one at a time.
      fileParallelism: !usingPostgres,
    },
  };
});
