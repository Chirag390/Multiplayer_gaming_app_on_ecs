import { GAME } from '@neon-arena/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { PageHeader, PickupIcon, TankBadge } from '../components/Bits';
import { botPlayers } from '../game/botRoster';
import { PRACTICE_DEFAULTS, PRACTICE_LENGTHS, practiceQuery, SKILLS, GUEST, type PracticeSettings } from '../game/practice';
import { formatClock } from '../lib/format';

/** Set up a match against bots. Nothing to wait for and no account needed. */
export default function Practice() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<PracticeSettings>(PRACTICE_DEFAULTS);
  const myColor = user?.avatarColor ?? GUEST.color;
  const bots = botPlayers(GAME.ROOM_MAX_PLAYERS - 1, myColor);
  const set = (patch: Partial<PracticeSettings>) => setSettings((current) => ({ ...current, ...patch }));

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Practice"
        lead="A full match against bots, right now. Learn the arena, try the power-ups, warm up before a real room."
      />

      <form
        className="plate p-5 sm:p-7"
        onSubmit={(event) => {
          event.preventDefault();
          navigate(`/practice/play?${practiceQuery(settings)}`);
        }}
      >
        <fieldset>
          <legend className="condensed text-xl font-semibold">Opponents</legend>
          <p className="mt-1 text-sm text-mute">
            {settings.bots} {settings.bots === 1 ? 'bot' : 'bots'}, so {settings.bots + 1} tanks in the arena.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {bots.map((bot, index) => {
              const count = index + 1;
              const on = count <= settings.bots;
              return (
                <label
                  key={bot.id}
                  title={`${count} ${count === 1 ? 'bot' : 'bots'}`}
                  className={`grid size-14 cursor-pointer place-items-center rounded-sm border transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-volt ${
                    on ? 'border-seam bg-plate' : 'border-seam/50 opacity-35 hover:opacity-70'
                  }`}
                >
                  <input type="radio" name="bots" value={count} checked={settings.bots === count} onChange={() => set({ bots: count })} className="sr-only" />
                  <TankBadge color={bot.color} size={34} />
                  <span className="sr-only">{count}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="mt-8">
          <legend className="condensed text-xl font-semibold">Difficulty</legend>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {SKILLS.map((skill) => (
              <label
                key={skill.id}
                className={`cursor-pointer rounded-sm border px-4 py-3 transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-volt ${
                  settings.skill === skill.id ? 'border-ion bg-ion/10' : 'border-seam hover:border-ion/50'
                }`}
              >
                <input type="radio" name="skill" value={skill.id} checked={settings.skill === skill.id} onChange={() => set({ skill: skill.id })} className="sr-only" />
                <span className={`condensed block text-lg font-semibold ${settings.skill === skill.id ? 'text-ion' : ''}`}>{skill.name}</span>
                <span className="block text-sm text-mute">{skill.detail}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-8">
          <legend className="condensed text-xl font-semibold">Match length</legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {PRACTICE_LENGTHS.map((seconds) => (
              <label
                key={seconds}
                className={`tabular cursor-pointer rounded-sm border px-5 py-2.5 font-semibold transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-volt ${
                  settings.seconds === seconds ? 'border-ion bg-ion/10 text-ion' : 'border-seam text-mute hover:border-ion/50'
                }`}
              >
                <input type="radio" name="seconds" value={seconds} checked={settings.seconds === seconds} onChange={() => set({ seconds })} className="sr-only" />
                {formatClock(seconds)}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mt-9 flex flex-wrap items-center gap-4">
          <button type="submit" className="btn btn-primary btn-big">
            Start practice
          </button>
          {!user && (
            <p className="text-sm text-mute">
              Practice results are not saved.{' '}
              <Link to="/register" className="link">
                Create an account
              </Link>{' '}
              to play ranked rooms with friends.
            </p>
          )}
        </div>
      </form>

      <section aria-labelledby="pads-heading" className="mt-10">
        <h2 id="pads-heading" className="text-2xl">
          Pads to fight over
        </h2>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {(
            [
              ['repair', 'Repair', `Restores ${GAME.REPAIR_AMOUNT} armour. Only taken when you are damaged.`],
              ['shield', 'Shield', `Absorbs the next ${GAME.SHIELD_POINTS} damage for up to ${GAME.SHIELD_DURATION_MS / 1000} seconds.`],
              ['rapid', 'Rapid fire', `Fire twice as fast for ${GAME.POWERUP_DURATION_MS / 1000} seconds.`],
              ['spread', 'Spread shot', `Three shells per shot for ${GAME.POWERUP_DURATION_MS / 1000} seconds. Sits in the centre bunker.`],
            ] as const
          ).map(([kind, name, body]) => (
            <li key={kind} className="plate-quiet flex gap-4 p-4">
              <PickupIcon kind={kind} size={34} />
              <span>
                <span className="condensed block text-lg font-semibold">{name}</span>
                <span className="text-sm text-mute">{body}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
