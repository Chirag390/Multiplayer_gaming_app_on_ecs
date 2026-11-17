import type { LeaderboardPage } from '@neon-arena/shared';
import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../http/middleware';
import type { Deps } from './deps';

const query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export function leaderboardRoutes({ repos }: Deps): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { limit, offset } = parse(query, req.query);
    const page = await repos.matches.leaderboard(limit, offset);
    const body: LeaderboardPage = {
      items: page.items.map((row, index) => ({ rank: offset + index + 1, ...row })),
      total: page.total,
    };
    res.json(body);
  });

  return router;
}
