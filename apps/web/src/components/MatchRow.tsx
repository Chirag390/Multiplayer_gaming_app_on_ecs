import type { MatchSummary } from '@neon-arena/shared';
import { Link } from 'react-router';
import { formatDate, formatNumber, ordinal } from '../lib/format';

/** One match as a single line: result first, the way a player scans their history. */
export function MatchRow({ match, meId }: { match: MatchSummary; meId: string }) {
  const won = match.winnerUserId === meId;
  return (
    <li>
      <Link
        to={`/matches/${match.id}`}
        className="plate-quiet group flex items-center gap-4 px-4 py-3 transition-colors hover:border-ion/60"
      >
        <span
          className={`stencil w-20 shrink-0 text-2xl ${won ? 'text-volt' : 'text-mute'}`}
          aria-label={won ? 'Won' : `${ordinal(match.me.placement)} of ${match.playerCount}`}
        >
          {won ? 'Win' : ordinal(match.me.placement)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium group-hover:text-ion">{formatDate(match.endedAt)}</span>
          <span className="block text-sm text-mute">
            {match.me.eliminations} elims, {match.me.deaths} deaths, {match.playerCount} tanks
          </span>
        </span>
        <span className="tabular shrink-0 text-lg font-semibold text-volt">{formatNumber(match.me.score)}</span>
      </Link>
    </li>
  );
}
