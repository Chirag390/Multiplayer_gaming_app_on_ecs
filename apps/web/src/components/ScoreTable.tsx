import { Link } from 'react-router';
import { formatNumber, ordinal } from '../lib/format';
import { TankBadge } from './Bits';

export interface ScoreRow {
  id: string;
  name: string;
  color: string;
  eliminations: number;
  deaths: number;
  score: number;
  placement: number;
}

interface ScoreTableProps {
  rows: ScoreRow[];
  /** Highlights this player's row. */
  meId?: string;
  /** Link names to player profiles. Off inside the arena, where leaving the page would abandon the match. */
  linkPlayers?: boolean;
  compact?: boolean;
}

/** The one scoreboard layout, used in the arena, on the results screen and in match history. */
export function ScoreTable({ rows, meId, linkPlayers = false, compact = false }: ScoreTableProps) {
  return (
    <table className={`table-grid w-full ${compact ? 'table-compact text-sm' : ''}`}>
      <thead>
        <tr>
          <th scope="col" className="w-12">
            <abbr title="Place" className="no-underline">
              #
            </abbr>
          </th>
          <th scope="col">Player</th>
          <th scope="col" className="num">
            <abbr title="Eliminations" className="no-underline">
              Elims
            </abbr>
          </th>
          <th scope="col" className="num">
            Deaths
          </th>
          <th scope="col" className="num">
            Score
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const isMe = row.id === meId;
          return (
            <tr key={row.id} className={isMe ? 'bg-ion/[0.08] shadow-[inset_3px_0_0_var(--color-ion)]' : undefined}>
              <td className={`tabular font-semibold ${row.placement === 1 ? 'text-volt' : 'text-mute'}`}>
                {compact ? row.placement : ordinal(row.placement)}
              </td>
              <td>
                <span className="flex min-w-0 items-center gap-2.5">
                  <TankBadge color={row.color} size={compact ? 20 : 26} />
                  {linkPlayers ? (
                    <Link to={`/players/${row.id}`} className="link truncate">
                      {row.name}
                    </Link>
                  ) : (
                    <span className="truncate font-medium">{row.name}</span>
                  )}
                  {isMe && <span className="text-sm text-ion">you</span>}
                </span>
              </td>
              <td className="num">{row.eliminations}</td>
              <td className="num text-mute">{row.deaths}</td>
              <td className="num font-semibold text-volt">{formatNumber(row.score)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
