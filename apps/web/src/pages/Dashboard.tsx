import { Link } from 'react-router';
import { useUser } from '../auth/AuthContext';
import { StatBlock, TankBadge } from '../components/Bits';
import { EmptyState, ErrorNote, Loading } from '../components/Feedback';
import { MatchRow } from '../components/MatchRow';
import { practiceQuery, PRACTICE_DEFAULTS } from '../game/practice';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { JoinByCode } from './JoinRoom';

export default function Dashboard() {
  const user = useUser();
  const stats = useAsync(() => api.getStats(user.id), `stats:${user.id}`);
  const matches = useAsync(() => api.listMatches(), `matches:${user.id}`);
  const recent = matches.data?.items.slice(0, 6) ?? [];

  return (
    <>
      <header className="mb-8 flex items-center gap-4">
        <TankBadge color={user.avatarColor} size={56} />
        <div className="min-w-0">
          <p className="text-mute">Hangar</p>
          <h1 className="truncate text-4xl sm:text-5xl">{user.displayName}</h1>
        </div>
      </header>

      <section aria-label="Play" className="grid gap-4 lg:grid-cols-[1.25fr_1fr_1fr]">
        <div className="plate flex flex-col p-6">
          <h2 className="text-2xl">Quick fight</h2>
          <p className="mt-2 flex-1 text-mute">Straight into a match against five bots. Nothing to wait for.</p>
          <Link to={`/practice/play?${practiceQuery(PRACTICE_DEFAULTS)}`} className="btn btn-primary btn-big mt-6 self-start">
            Play now
          </Link>
          <Link to="/practice" className="link mt-3 self-start text-sm">
            Choose bots and difficulty
          </Link>
        </div>
        <div className="plate flex flex-col p-6">
          <h2 className="text-2xl">Host a room</h2>
          <p className="mt-2 flex-1 text-mute">Get a code and bring up to seven friends. These matches count.</p>
          <Link to="/rooms/new" className="btn btn-steel mt-6 self-start">
            Create room
          </Link>
        </div>
        <div className="plate flex flex-col p-6">
          <h2 className="text-2xl">Join a room</h2>
          <p className="mt-2 flex-1 text-mute">Type the code the host sent you.</p>
          <JoinByCode className="mt-6" />
        </div>
      </section>

      <section aria-labelledby="stats-heading" className="mt-12">
        <h2 id="stats-heading" className="mb-4 text-2xl">
          Your record
        </h2>
        <div className="plate-quiet p-6">
          {stats.error ? (
            <ErrorNote error={stats.error} onRetry={stats.reload} />
          ) : stats.data ? (
            <StatBlock stats={stats.data} />
          ) : (
            <Loading label="Loading your record" />
          )}
        </div>
      </section>

      <section aria-labelledby="recent-heading" className="mt-12">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 id="recent-heading" className="text-2xl">
            Recent matches
          </h2>
          {recent.length > 0 && (
            <Link to="/matches" className="link">
              All matches
            </Link>
          )}
        </div>
        {matches.error ? (
          <ErrorNote error={matches.error} onRetry={matches.reload} />
        ) : !matches.data ? (
          <Loading label="Loading matches" />
        ) : recent.length === 0 ? (
          <EmptyState title="No ranked matches yet">Host or join a room. Practice matches are not recorded.</EmptyState>
        ) : (
          <ul className="grid gap-2">
            {recent.map((match) => (
              <MatchRow key={match.id} match={match} meId={user.id} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
