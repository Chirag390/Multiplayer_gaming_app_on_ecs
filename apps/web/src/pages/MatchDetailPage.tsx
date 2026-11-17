import { Link, useParams } from 'react-router';
import { useUser } from '../auth/AuthContext';
import { PageHeader, TankBadge } from '../components/Bits';
import { ErrorNote, Loading } from '../components/Feedback';
import { ScoreTable } from '../components/ScoreTable';
import { api } from '../lib/api';
import { formatClock, formatDate } from '../lib/format';
import { useAsync } from '../lib/useAsync';

export default function MatchDetailPage() {
  const { id = '' } = useParams();
  const user = useUser();
  const match = useAsync(() => api.getMatch(id), `match:${id}`);

  if (match.error) {
    return (
      <>
        <PageHeader title="Match" />
        <ErrorNote error={match.error} />
        <Link to="/matches" className="link mt-4 inline-block">
          Back to match history
        </Link>
      </>
    );
  }
  if (!match.data) return <Loading label="Loading the match" />;

  const data = match.data;
  const winner = data.players.find((p) => p.userId === data.winnerUserId);
  const facts: [string, string][] = [
    ['Played', formatDate(data.endedAt)],
    ['Room', data.roomCode],
    ['Length', formatClock(data.durationSeconds)],
    ['Tanks', String(data.playerCount)],
  ];

  return (
    <>
      <Link to="/matches" className="link text-sm">
        Back to match history
      </Link>
      <header className="mt-3 mb-8 flex flex-wrap items-center gap-4">
        {winner && <TankBadge color={winner.avatarColor} size={56} />}
        <div>
          <p className="text-mute">{winner ? 'Winner' : 'Result'}</p>
          <h1 className="text-4xl sm:text-5xl">{winner ? (winner.userId === user.id ? 'You won' : winner.displayName) : 'No winner'}</h1>
        </div>
      </header>

      <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label} className="plate-quiet px-4 py-3">
            <dt className="text-xs text-mute">{label}</dt>
            <dd className="text-lg font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="plate overflow-x-auto p-2">
        <ScoreTable
          linkPlayers
          meId={user.id}
          rows={data.players.map((p) => ({
            id: p.userId,
            name: p.displayName,
            color: p.avatarColor,
            eliminations: p.eliminations,
            deaths: p.deaths,
            score: p.score,
            placement: p.placement,
          }))}
        />
      </div>
    </>
  );
}
