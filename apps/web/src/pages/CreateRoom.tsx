import { GAME } from '@neon-arena/shared';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useUser } from '../auth/AuthContext';
import { PageHeader, TankBadge } from '../components/Bits';
import { ErrorNote } from '../components/Feedback';
import { botColor } from '../game/botRoster';
import { api, ApiError } from '../lib/api';

const SIZES = Array.from({ length: GAME.ROOM_MAX_PLAYERS - GAME.ROOM_MIN_PLAYERS + 1 }, (_, i) => GAME.ROOM_MIN_PLAYERS + i);

export default function CreateRoom() {
  const user = useUser();
  const navigate = useNavigate();
  const [maxPlayers, setMaxPlayers] = useState<number>(GAME.ROOM_MAX_PLAYERS);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    setBusy(true);
    try {
      const room = await api.createRoom(maxPlayers);
      navigate(`/rooms/${room.code}`);
    } catch (cause) {
      setFailure(cause instanceof ApiError ? cause : new ApiError('INTERNAL_ERROR', 'Could not create the room. Try again.'));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Host a room"
        lead={`A ${GAME.MATCH_DURATION_SECONDS / 60}-minute free-for-all. Most eliminations wins, and every match counts towards the leaderboard.`}
      />
      <form onSubmit={handleSubmit} className="plate p-5 sm:p-7">
        {failure && (
          <div className="mb-6">
            <ErrorNote error={failure} />
          </div>
        )}

        <fieldset>
          <legend className="condensed text-xl font-semibold">How many tanks?</legend>
          <p className="mt-1 text-sm text-mute">Including yours. The match can start as soon as a second player is in.</p>
          <div className="mt-5 grid grid-cols-4 gap-2 sm:grid-cols-7">
            {SIZES.map((size) => (
              <label
                key={size}
                className={`flex cursor-pointer flex-col items-center gap-1 rounded-sm border py-3 transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-volt ${
                  maxPlayers === size ? 'border-ion bg-ion/10 text-ion' : 'border-seam text-mute hover:border-ion/50'
                }`}
              >
                <input type="radio" name="maxPlayers" value={size} checked={maxPlayers === size} onChange={() => setMaxPlayers(size)} className="sr-only" />
                <span className="stencil tabular text-3xl">{size}</span>
              </label>
            ))}
          </div>
          <div aria-hidden="true" className="mt-5 flex flex-wrap gap-1.5">
            {Array.from({ length: maxPlayers }, (_, i) => (
              <TankBadge key={i} color={i === 0 ? user.avatarColor : botColor(i - 1)} size={30} className={i === 0 ? '' : 'opacity-40'} />
            ))}
          </div>
        </fieldset>

        <div className="mt-8 flex flex-wrap gap-3">
          <button type="submit" className="btn btn-primary btn-big" disabled={busy}>
            {busy ? 'Opening the room…' : 'Open the room'}
          </button>
          <Link to="/dashboard" className="btn btn-steel btn-big">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
