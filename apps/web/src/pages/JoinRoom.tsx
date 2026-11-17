import { GAME, roomCodeSchema } from '@neon-arena/shared';
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { PageHeader } from '../components/Bits';
import { api, ApiError } from '../lib/api';
import { DEMO_ROOM_CODE } from '../lib/api/mock';
import { config } from '../lib/config';

/** The code box and button. Used on its own page and inline on the dashboard. */
export function JoinByCode({ className = '', autoFocus = false, large = false }: { className?: string; autoFocus?: boolean; large?: boolean }) {
  const navigate = useNavigate();
  const inputId = useId();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = roomCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a room code');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const room = await api.joinRoom(parsed.data);
      navigate(`/rooms/${room.code}`);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not join the room. Try again.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={className}>
      <label htmlFor={inputId} className="sr-only">
        Room code
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          className={`input stencil min-w-0 flex-1 text-center tracking-[0.25em] uppercase placeholder:font-sans placeholder:tracking-normal placeholder:normal-case ${
            large ? 'min-h-16 text-3xl' : 'text-xl'
          }`}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Code"
          maxLength={GAME.ROOM_CODE_LENGTH + 2}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${inputId}-error` : undefined}
        />
        <button type="submit" className={`btn btn-primary shrink-0 ${large ? 'btn-big' : ''}`} disabled={busy}>
          {busy ? 'Joining…' : 'Join'}
        </button>
      </div>
      {error && (
        <p id={`${inputId}-error`} role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </form>
  );
}

export default function JoinRoom() {
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Join a room" lead="Ask the host for the six-character code shown in their lobby." />
      <div className="plate p-5 sm:p-7">
        <JoinByCode autoFocus large />
        {config.useMockApi && (
          <p className="mt-5 text-sm text-mute">
            No second player to hand? A room hosted by a bot is always open:{' '}
            <span className="stencil text-base tracking-widest text-ink">{DEMO_ROOM_CODE}</span>
          </p>
        )}
        <p className="mt-6 text-sm">
          <Link to="/rooms/new" className="link">
            Host a room instead
          </Link>
        </p>
      </div>
    </div>
  );
}
