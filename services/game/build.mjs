import { build } from 'esbuild';

/*
  Produces dist/index.js: this service's own code and the shared package in one file.

  - Third-party packages stay external (packages: 'external'), so they are loaded
    from node_modules at run time. Native modules such as argon2 cannot be bundled,
    and this keeps the output small and readable.
  - @neon-arena/shared is TypeScript source with no build of its own, so it is
    pointed at its entry file and compiled into the bundle.

  This is the artefact Phase 6 copies into the Docker image.
*/
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  alias: { '@neon-arena/shared': '../../packages/shared/src/index.ts' },
  sourcemap: true,
  logLevel: 'info',
});
