import { updateProfileSchema, type PlayerStats } from '@neon-arena/shared';
import { Router } from 'express';
import { errors } from '../errors';
import { authOf, parse, requireAuth } from '../http/middleware';
import { toPublicUser, toUser, type Deps } from './deps';

export function userRoutes({ repos }: Deps): Router {
  const router = Router();

  // "/me" is registered before "/:id" so that "me" is never looked up as a user id.
  router.get('/me', requireAuth, async (_req, res) => {
    const user = await repos.users.findById(authOf(res).userId);
    if (!user) throw errors.unauthorized('This account no longer exists.');
    res.json(toUser(user));
  });

  router.patch('/me', requireAuth, async (req, res) => {
    const patch = parse(updateProfileSchema, req.body);
    const user = await repos.users.update(authOf(res).userId, patch);
    if (!user) throw errors.unauthorized('This account no longer exists.');
    res.json(toUser(user));
  });

  router.get('/:id', async (req, res) => {
    const user = await repos.users.findById(req.params.id);
    if (!user) throw errors.notFound('That player does not exist.');
    res.json(toPublicUser(user));
  });

  router.get('/:id/stats', async (req, res) => {
    const user = await repos.users.findById(req.params.id);
    if (!user) throw errors.notFound('That player does not exist.');
    const [totals, rank] = await Promise.all([repos.matches.totalsFor(user.id), repos.matches.rankOf(user.id)]);
    const stats: PlayerStats = {
      userId: user.id,
      ...totals,
      winRate: totals.matchesPlayed ? totals.wins / totals.matchesPlayed : 0,
      kdRatio: totals.deaths ? totals.eliminations / totals.deaths : totals.eliminations,
      rank,
    };
    res.json(stats);
  });

  return router;
}
