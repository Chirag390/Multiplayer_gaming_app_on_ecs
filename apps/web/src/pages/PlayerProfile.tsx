import { Link, useParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { StatBlock, TankBadge } from '../components/Bits';
import { ErrorNote, Loading } from '../components/Feedback';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import { useAsync } from '../lib/useAsync';

/** Public view of any player: name, colour and lifetime record. Never shows an email address. */
export default function PlayerProfile() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const player = useAsync(() => api.getUser(id), `user:${id}`);
  const stats = useAsync(() => api.getStats(id), `stats:${id}`);

  if (player.error) {
    return (
      <>
        <ErrorNote error={player.error} />
        <Link to="/leaderboard" className="link mt-4 inline-block">
          Back to the leaderboard
        </Link>
      </>
    );
  }
  if (!player.data) return <Loading label="Loading the player" />;

  return (
    <>
      <Link to="/leaderboard" className="link text-sm">
        Back to the leaderboard
      </Link>
      <header className="mt-3 mb-8 flex flex-wrap items-center gap-4">
        <TankBadge color={player.data.avatarColor} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-4xl sm:text-6xl">{player.data.displayName}</h1>
          <p className="text-mute">In the arena since {formatDate(player.data.createdAt)}</p>
        </div>
        {user?.id === id && (
          <Link to="/profile" className="btn btn-steel">
            Edit your profile
          </Link>
        )}
      </header>

      <div className="plate-quiet p-6">
        {stats.error ? (
          <ErrorNote error={stats.error} onRetry={stats.reload} />
        ) : stats.data ? (
          <StatBlock stats={stats.data} />
        ) : (
          <Loading label="Loading the record" />
        )}
      </div>
    </>
  );
}
