import type { LeaderboardEntry } from '@neon-arena/shared';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { PageHeader, TankBadge } from '../components/Bits';
import { EmptyState, ErrorNote, Loading } from '../components/Feedback';
import { api } from '../lib/api';
import { formatNumber } from '../lib/format';
import { useAsync } from '../lib/useAsync';

export default function Leaderboard() {
  const { user } = useAuth();
  const board = useAsync(() => api.getLeaderboard(100, 0), 'leaderboard');
  const items = board.data?.items ?? [];
  const podium = items.slice(0, 3);
  const rest = items.slice(3);

  return (
    <>
      <PageHeader
        title="Leaderboard"
        lead={board.data ? `${formatNumber(board.data.total)} ranked players, by lifetime score from ranked rooms.` : undefined}
      />

      {board.error ? (
        <ErrorNote error={board.error} onRetry={board.reload} />
      ) : !board.data ? (
        <Loading label="Loading the leaderboard" />
      ) : items.length === 0 ? (
        <EmptyState title="Nobody is ranked yet">Finish a match in a room to take first place.</EmptyState>
      ) : (
        <>
          <ol aria-label="Top three" className="grid gap-3 sm:grid-cols-3">
            {podium.map((entry) => (
              <PodiumCard key={entry.userId} entry={entry} isMe={entry.userId === user?.id} />
            ))}
          </ol>

          {rest.length > 0 && (
            <div className="plate mt-6 overflow-x-auto">
              <table className="table-grid w-full">
                <thead>
                  <tr>
                    <th scope="col" className="w-16">
                      Rank
                    </th>
                    <th scope="col">Player</th>
                    <th scope="col" className="num max-sm:hidden">
                      Matches
                    </th>
                    <th scope="col" className="num">
                      Wins
                    </th>
                    <th scope="col" className="num">
                      Score
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rest.map((entry) => {
                    const isMe = entry.userId === user?.id;
                    return (
                      <tr key={entry.userId} className={isMe ? 'bg-ion/[0.08] shadow-[inset_3px_0_0_var(--color-ion)]' : undefined}>
                        <td className="tabular font-semibold text-mute">{entry.rank}</td>
                        <td>
                          <span className="flex min-w-0 items-center gap-2.5">
                            <TankBadge color={entry.avatarColor} size={26} />
                            <Link to={`/players/${entry.userId}`} className="link truncate">
                              {entry.displayName}
                            </Link>
                            {isMe && <span className="text-sm text-ion">you</span>}
                          </span>
                        </td>
                        <td className="num max-sm:hidden">{formatNumber(entry.matchesPlayed)}</td>
                        <td className="num">{formatNumber(entry.wins)}</td>
                        <td className="num font-semibold text-volt">{formatNumber(entry.totalScore)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

function PodiumCard({ entry, isMe }: { entry: LeaderboardEntry; isMe: boolean }) {
  const first = entry.rank === 1;
  return (
    <li className={`plate relative overflow-hidden p-5 ${first ? 'sm:order-none' : ''} ${isMe ? 'ring-1 ring-ion/60' : ''}`}>
      <span aria-hidden="true" className={`stencil absolute -top-3 right-3 text-8xl ${first ? 'text-volt/25' : 'text-ink/10'}`}>
        {entry.rank}
      </span>
      <TankBadge color={entry.avatarColor} size={first ? 54 : 44} />
      <p className="mt-4 text-sm text-mute">{first ? 'Top of the arena' : `Rank ${entry.rank}`}</p>
      <Link to={`/players/${entry.userId}`} className="condensed block truncate text-2xl font-bold hover:text-ion">
        {entry.displayName}
        {isMe && <span className="ml-2 text-base font-medium text-ion">you</span>}
      </Link>
      <p className="mt-3 flex gap-5 text-sm">
        <span>
          <span className="stencil tabular block text-3xl text-volt">{formatNumber(entry.totalScore)}</span>
          <span className="text-mute">score</span>
        </span>
        <span>
          <span className="stencil tabular block text-3xl">{formatNumber(entry.wins)}</span>
          <span className="text-mute">wins</span>
        </span>
      </p>
    </li>
  );
}
