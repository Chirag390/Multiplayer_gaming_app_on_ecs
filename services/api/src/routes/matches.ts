import type { MatchDetail, MatchSummary, Page } from '@neon-arena/shared';
import { Router } from 'express';
import { z } from 'zod';
import { errors } from '../errors';
import { authOf, parse, requireAuth } from '../http/middleware';
import type { MatchRecord } from '../repos/types';
import type { Deps } from './deps';

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(100).optional(),
});

function summarise(match: MatchRecord): Omit<MatchSummary, 'me'> {
  const winner = match.players.find((p) => p.placement === 1 && p.score > 0) ?? null;
  return {
    id: match.id,
    game: match.game,
    roomCode: match.roomCode,
    endedAt: match.endedAt.toISOString(),
    durationSeconds: match.durationSeconds,
    playerCount: match.players.length,
    winnerUserId: winner?.userId ?? null,
    winnerName: winner?.displayName ?? null,
    endedReason: match.endedReason,
  };
}

export function matchRoutes({ repos }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req, res) => {
    const { limit, cursor } = parse(listQuery, req.query);
    const { userId } = authOf(res);
    const page = await repos.matches.listForUser(userId, limit, cursor ?? null);
    const body: Page<MatchSummary> = {
      items: page.items.map((match) => ({
        ...summarise(match),
        me: match.players.find((p) => p.userId === userId)!,
      })),
      nextCursor: page.nextCursor,
    };
    res.json(body);
  });

  router.get('/:id', async (req, res) => {
    const { userId } = authOf(res);
    const match = await repos.matches.findById(req.params.id);
    // A match you did not play in is reported as missing, not forbidden: answering 403
    // would confirm that the id exists.
    if (!match || !match.players.some((p) => p.userId === userId)) {
      throw errors.notFound('That match does not exist.');
    }
    const body: MatchDetail = {
      ...summarise(match),
      players: [...match.players].sort((a, b) => a.placement - b.placement),
    };
    res.json(body);
  });

  return router;
}
