import { build } from 'esbuild';

/*
  Produces two programs, each one file with the API's own code and the shared package:
    dist/index.js     the API server
    dist/migrate.js   the migration runner (a one-off ECS task in AWS, ADR 0008)

  - Third-party packages stay external (packages: 'external'), so they are loaded
    from node_modules at run time. Native modules such as argon2 cannot be bundled,
    and this keeps the output small and readable.
  - @neon-arena/shared is TypeScript source with no build of its own, so it is
    pointed at its entry file and compiled into the bundle.

  This is the artefact Phase 6 copies into the Docker image.
*/
await build({
  entryPoints: ['src/index.ts', 'src/migrate.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  alias: { '@neon-arena/shared': '../../packages/shared/src/index.ts' },
  sourcemap: true,
  logLevel: 'info',
});
