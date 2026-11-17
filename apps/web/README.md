# apps/web

The Neon Arena frontend: React, Vite, TypeScript, Tailwind CSS and the Phaser 3 game client. It builds to static files (`dist/`) which are served by Nginx locally (Phase 6) and by S3 + CloudFront in AWS (Phase 7).

## Commands

Run from the repository root.

| Command | What it does |
|---------|--------------|
| `npm run dev` | Development server with hot reload at http://localhost:5173 |
| `npm run build` | Typecheck, then build the production bundle into `apps/web/dist` |
| `npm run preview` | Serve the built bundle at http://localhost:4173 |
| `npm run typecheck` | TypeScript, no output files |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests |

## Layout

```
src/
├── main.tsx            Entry: router + auth provider
├── App.tsx             Route table; the arena is lazy-loaded
├── index.css           Tailwind import and the design tokens
├── auth/               Session state and the route guard
├── components/         Shared UI: shell, tank badge, score table, feedback states
│   └── game/           The play screen: HUD, touch sticks, pause menu, results
├── pages/              One file per screen; Practice and PracticePlay need no account
├── game/               Phaser scene, textures drawn in code, sound effects, match drivers, bots
└── lib/
    ├── api/            Api interface, HTTP client, mock backend
    ├── config.ts       Build-time configuration (VITE_ variables)
    └── ...             Formatting, storage, hooks
```

## Configuration

Copy `.env.example` to `.env.local` to override. Every `VITE_` value is baked into the bundle at build time and is public.

| Variable | Default | Meaning |
|----------|---------|---------|
| `VITE_USE_MOCK_API` | `true` | `true` runs with no backend (data in this browser only). `false` calls the real API |
| `VITE_API_BASE_URL` | `/api/v1` | Where the REST API lives. Same origin by design |
| `VITE_SOCKET_PATH` | `/socket.io` | Socket.IO path (used from Phase 4) |
| `VITE_PRACTICE_MATCH_SECONDS` | empty | Shorter practice matches while developing |

How it fits together is explained in `docs/runbooks/phase-02.md`.
