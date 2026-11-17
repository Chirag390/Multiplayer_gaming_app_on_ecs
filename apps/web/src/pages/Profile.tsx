import { fieldErrors, PLAYER_COLORS, updateProfileSchema } from '@neon-arena/shared';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth, useUser } from '../auth/AuthContext';
import { StatBlock, TankBadge } from '../components/Bits';
import { ErrorNote, Loading } from '../components/Feedback';
import { Field } from '../components/Field';
import { api, ApiError } from '../lib/api';
import { formatDate } from '../lib/format';
import { useAsync } from '../lib/useAsync';

const COLOR_NAMES: Record<string, string> = {
  '#3df0ff': 'Cyan',
  '#ff3d9a': 'Pink',
  '#f7ff3c': 'Yellow',
  '#7dff6b': 'Green',
  '#b18cff': 'Violet',
  '#ff9a3d': 'Orange',
  '#5c8dff': 'Blue',
  '#ff5c5c': 'Red',
};

export default function Profile() {
  const user = useUser();
  const { setUser, logout } = useAuth();
  const navigate = useNavigate();
  const stats = useAsync(() => api.getStats(user.id), `stats:${user.id}`);

  const [displayName, setDisplayName] = useState(user.displayName);
  const [avatarColor, setAvatarColor] = useState(user.avatarColor);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const changed = displayName.trim() !== user.displayName || avatarColor !== user.avatarColor;

  async function handleLogout() {
    await logout();
    navigate('/');
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    setSaved(false);
    const parsed = updateProfileSchema.safeParse({ displayName, avatarColor });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      setUser(await api.updateMe(parsed.data));
      setSaved(true);
    } catch (cause) {
      setFailure(cause instanceof ApiError ? cause : new ApiError('INTERNAL_ERROR', 'Could not save. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="mb-8 flex flex-wrap items-center gap-4">
        <TankBadge color={avatarColor} size={64} />
        <div className="min-w-0 flex-1">
          <p className="text-mute">Your profile</p>
          <h1 className="truncate text-4xl sm:text-5xl">{displayName.trim() || user.displayName}</h1>
        </div>
        <button type="button" className="btn btn-steel" onClick={() => void handleLogout()}>
          Log out
        </button>
      </header>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <form onSubmit={handleSubmit} noValidate className="plate space-y-7 p-5 sm:p-7">
          {failure && <ErrorNote error={failure} />}

          <Field
            label="Display name"
            name="displayName"
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setSaved(false);
            }}
            error={errors.displayName}
            hint="Shown above your tank in the arena and on the leaderboard."
            maxLength={24}
          />

          <fieldset>
            <legend className="text-sm font-medium">Tank colour</legend>
            <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8">
              {PLAYER_COLORS.map((color) => (
                <label
                  key={color}
                  title={COLOR_NAMES[color]}
                  className={`grid aspect-square cursor-pointer place-items-center rounded-sm border transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-volt ${
                    avatarColor === color ? 'border-ink bg-ink/10' : 'border-seam hover:border-mute'
                  }`}
                >
                  <input
                    type="radio"
                    name="avatarColor"
                    value={color}
                    checked={avatarColor === color}
                    onChange={() => {
                      setAvatarColor(color);
                      setSaved(false);
                    }}
                    className="sr-only"
                  />
                  <TankBadge color={color} size={34} />
                  <span className="sr-only">{COLOR_NAMES[color]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" className="btn btn-primary" disabled={busy || !changed}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
            {saved && (
              <p role="status" className="text-ion">
                Changes saved
              </p>
            )}
          </div>
        </form>

        <dl className="plate-quiet h-fit space-y-4 p-6">
          <div>
            <dt className="text-sm text-mute">Username</dt>
            <dd className="font-semibold">{user.username}</dd>
          </div>
          <div>
            <dt className="text-sm text-mute">Email</dt>
            <dd className="font-semibold break-all">{user.email}</dd>
          </div>
          <div>
            <dt className="text-sm text-mute">Joined</dt>
            <dd className="font-semibold">{formatDate(user.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-sm text-mute">Public page</dt>
            <dd>
              <Link to={`/players/${user.id}`} className="link">
                How others see you
              </Link>
            </dd>
          </div>
        </dl>
      </div>

      <section aria-labelledby="record-heading" className="mt-12">
        <h2 id="record-heading" className="mb-4 text-2xl">
          Lifetime record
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
    </>
  );
}
