import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/*
  Where the dev server forwards API and game traffic. Overridable so that a second dev
  server can talk to a second game process, which is how Phase 5 shows one room shared
  by two game servers:  $env:DEV_GAME_TARGET="http://localhost:3002"; npm run dev -- --port 5174
  These are read by Vite on your machine only; nothing here reaches the browser bundle.
*/
const apiTarget = process.env.DEV_API_TARGET ?? 'http://localhost:3000';
const gameTarget = process.env.DEV_GAME_TARGET ?? 'http://localhost:3001';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Same path routing CloudFront does in AWS: the browser only ever talks to one origin.
    // Unused while VITE_USE_MOCK_API=true; becomes live in Phase 3 (API) and Phase 4 (game).
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
      '/socket.io': { target: gameTarget, ws: true },
    },
  },
  preview: { port: 4173 },
  build: {
    sourcemap: true,
    // Phaser is one large library. It is loaded on demand (only when an arena is shown),
    // so its size does not slow the first page load.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
