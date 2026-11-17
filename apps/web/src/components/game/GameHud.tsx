import { GAME, type PickupKind } from '@neon-arena/shared';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CalloutTone, HudState, MeHud } from '../../game/hud';
import { sfx } from '../../game/sfx';
import { formatClock, ordinal } from '../../lib/format';
import { PickupIcon, TankBadge } from '../Bits';
import { ScoreTable } from '../ScoreTable';

interface GameHudProps {
  hud: HudState;
  meId: string;
  touch: boolean;
  roomCode: string | null;
  onMenu: () => void;
}

const TONE: Record<CalloutTone, string> = {
  ion: 'text-ion [text-shadow:0_0_24px_rgb(54_226_255/0.7)]',
  plasma: 'text-danger [text-shadow:0_0_24px_rgb(255_71_102/0.7)]',
  volt: 'text-volt [text-shadow:0_0_28px_rgb(255_197_61/0.8)]',
};

/**
 * Everything drawn over the canvas while the match runs. Only the buttons take
 * clicks or touches; the rest lets them through to the game.
 */
export function GameHud({ hud, meId, touch, roomCode, onMenu }: GameHudProps) {
  const [board, setBoard] = useState(false);
  const muted = useSyncExternalStore(sfx.subscribe, sfx.getMuted);
  useMatchSounds(hud);

  // Hold Tab for the full scoreboard, the way shooters do.
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        setBoard(true);
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === 'Tab') setBoard(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const me = hud.me;
  const lowTime = hud.phase === 'playing' && hud.secondsLeft <= 15;
  const leader = hud.standings[0];
  const playing = hud.phase !== 'ended';

  return (
    <div className="pointer-events-none absolute inset-0 z-20 select-none">
      {/* Top bar: menu and standing on the left, clock in the middle, feed on the right. */}
      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-[max(0.6rem,env(safe-area-inset-top))] px-[max(0.75rem,env(safe-area-inset-left))]">
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={onMenu}
            aria-label="Menu"
            className="pointer-events-auto grid size-11 place-items-center rounded-sm border border-white/10 bg-night/70 text-ink backdrop-blur hover:border-ion hover:text-ion"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => sfx.setMuted(!muted)}
            aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
            aria-pressed={!muted}
            className="pointer-events-auto grid size-11 place-items-center rounded-sm border border-white/10 bg-night/70 text-ink backdrop-blur hover:border-ion hover:text-ion"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 5L6 9H3v6h3l5 4z" />
              {muted ? <path d="M16 9l5 6M21 9l-5 6" /> : <path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" />}
            </svg>
          </button>
          {me && (
            <button
              type="button"
              onClick={() => setBoard((open) => !open)}
              aria-label="Scoreboard"
              aria-expanded={board}
              className="pointer-events-auto flex h-11 items-center gap-3 rounded-sm border border-white/10 bg-night/70 px-3 backdrop-blur"
            >
              <span className="stencil text-2xl leading-none text-ion">{ordinal(me.placement || 1)}</span>
              <span className="text-left text-xs leading-tight text-mute">
                <span className="tabular block font-semibold text-volt">{me.score}</span>
                of {hud.standings.length}
              </span>
            </button>
          )}
        </div>

        <div className="absolute left-1/2 top-[max(0.5rem,env(safe-area-inset-top))] -translate-x-1/2 text-center">
          <p
            role="timer"
            aria-label="Time left"
            className={`stencil tabular text-3xl sm:text-5xl ${lowTime ? 'text-danger [text-shadow:0_0_18px_rgb(255_71_102/0.7)]' : 'text-ink [text-shadow:0_2px_12px_rgb(0_0_0/0.8)]'}`}
          >
            {formatClock(hud.secondsLeft)}
          </p>
          {leader && leader.score > 0 && (
            <p className="mt-0.5 hidden items-center justify-center gap-1.5 text-xs text-mute sm:flex">
              Leader
              <TankBadge color={leader.color} size={14} />
              <span className="font-semibold text-ink">{leader.id === meId ? 'You' : leader.name}</span>
            </p>
          )}
        </div>

        {hud.feed.length > 0 && (
          <ul aria-label="Eliminations" className="flex max-w-[46vw] flex-col items-end gap-1 text-xs sm:text-sm">
            {hud.feed.map((item) => (
              <li
                key={item.id}
                className={`animate-feed flex items-center gap-1.5 rounded-sm px-2 py-1 backdrop-blur ${
                  item.involvesMe ? 'bg-ion/15 ring-1 ring-ion/40' : 'bg-night/70'
                }`}
              >
                <span style={{ color: item.killerColor }} className="truncate font-semibold">
                  {item.killerName}
                </span>
                <svg aria-label="eliminated" width="14" height="14" viewBox="0 0 24 24" className="shrink-0 text-mute" fill="currentColor">
                  <path d="M2 11h14l-3-3 1.5-1.5L20 12l-5.5 5.5L13 16l3-3H2z" />
                </svg>
                <span style={{ color: item.victimColor }} className="truncate font-semibold">
                  {item.victimName}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Callouts. */}
      <div aria-live="polite" className="absolute inset-x-0 top-[20%] flex flex-col items-center gap-1 px-4 text-center">
        {hud.callouts.map((callout) => (
          <div key={callout.id} className="animate-callout">
            <p className={`stencil text-3xl sm:text-5xl ${TONE[callout.tone]}`}>{callout.text}</p>
            {callout.detail && <p className="text-sm font-semibold text-ink/80 sm:text-base">{callout.detail}</p>}
          </div>
        ))}
      </div>

      {me && playing && <Vitals me={me} touch={touch} />}

      {hud.phase === 'countdown' && <Countdown value={hud.countdown} roomCode={roomCode} touch={touch} />}

      {hud.phase === 'playing' && me && !me.alive && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-night/45 backdrop-grayscale">
          <p className="stencil text-5xl text-danger [text-shadow:0_0_30px_rgb(255_71_102/0.6)] sm:text-7xl">Destroyed</p>
          {me.killedBy && (
            <p className="mt-3 flex items-center gap-2 text-lg">
              <span className="text-mute">by</span>
              <TankBadge color={me.killedBy.color} size={22} />
              <span className="font-semibold" style={{ color: me.killedBy.color }}>
                {me.killedBy.name}
              </span>
            </p>
          )}
          <p className="mt-6 text-mute">
            Back in <span className="stencil tabular text-3xl text-ink">{me.respawnIn}</span>
          </p>
        </div>
      )}

      {board && playing && (
        <div className="absolute inset-0 flex items-start justify-center bg-night/60 px-3 pt-20">
          <div className="plate pointer-events-auto w-full max-w-lg overflow-x-auto p-3">
            <ScoreTable rows={hud.standings} meId={meId} compact />
          </div>
        </div>
      )}
    </div>
  );
}

/** Health, shield and active power-ups. Bottom left with a mouse; bottom centre between the thumbs on a phone. */
function Vitals({ me, touch }: { me: MeHud; touch: boolean }) {
  const low = me.hp <= 25;
  const timed: [PickupKind, number, number][] = [
    ['rapid', me.rapidMs, GAME.POWERUP_DURATION_MS],
    ['spread', me.spreadMs, GAME.POWERUP_DURATION_MS],
    ['shield', me.shieldMs, GAME.SHIELD_DURATION_MS],
  ];
  const active = timed.filter(([, ms]) => ms > 0);
  return (
    <div
      className={`absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] ${
        touch ? 'left-1/2 w-[min(36vw,210px)] -translate-x-1/2' : 'left-4 w-72'
      }`}
    >
      {active.length > 0 && (
        <ul aria-label="Power-ups" className={`mb-2 flex gap-2 ${touch ? 'justify-center' : ''}`}>
          {active.map(([kind, ms, total]) => (
            <li key={kind} className="relative grid size-11 place-items-center rounded-full bg-night/75">
              <svg aria-hidden="true" viewBox="0 0 44 44" className="absolute inset-0 -rotate-90">
                <circle cx="22" cy="22" r="20" fill="none" stroke="rgb(255 255 255 / 0.12)" strokeWidth="3" />
                <circle
                  cx="22"
                  cy="22"
                  r="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeDasharray={`${(ms / total) * 125.7} 125.7`}
                  style={{ color: `var(--color-${kind === 'rapid' ? 'volt' : kind})` }}
                />
              </svg>
              <PickupIcon kind={kind} size={22} />
              <span className="sr-only">
                {kind} for {Math.ceil(ms / 1000)} seconds
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className={`rounded-sm border border-white/10 bg-night/75 backdrop-blur ${touch ? 'px-2.5 py-1.5' : 'px-3 py-2'}`}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-xs text-mute">Armour</span>
          <span className={`stencil tabular leading-none ${touch ? 'text-lg' : 'text-2xl'} ${low ? 'text-danger' : 'text-ink'}`}>
            {me.hp}
            {me.shield > 0 && <span className="text-shield"> +{me.shield}</span>}
          </span>
        </div>
        <div
          role="meter"
          aria-label="Armour"
          aria-valuemin={0}
          aria-valuemax={GAME.PLAYER_MAX_HP}
          aria-valuenow={me.hp}
          className="relative mt-1 h-2 overflow-hidden rounded-[2px] bg-white/10"
        >
          <div
            className={`h-full transition-[width] duration-150 ${low ? 'animate-pulse bg-danger' : 'bg-ion'}`}
            style={{ width: `${(me.hp / GAME.PLAYER_MAX_HP) * 100}%` }}
          />
          {[25, 50, 75].map((at) => (
            <span key={at} className="absolute inset-y-0 w-px bg-night" style={{ left: `${at}%` }} />
          ))}
        </div>
        {me.shield > 0 && (
          <div className="mt-1 h-1 overflow-hidden rounded-[2px] bg-white/10">
            <div className="h-full bg-shield" style={{ width: `${(me.shield / GAME.SHIELD_POINTS) * 100}%` }} />
          </div>
        )}
        {!touch && (
          <p className="mt-1.5 flex justify-between text-xs text-mute">
            <span className="flex gap-3">
              <span>
                <span className="tabular font-semibold text-ink">{me.eliminations}</span> elims
              </span>
              <span>
                <span className="tabular font-semibold text-ink">{me.deaths}</span> deaths
              </span>
            </span>
            {me.streak >= 2 && <span className="font-semibold text-volt">Streak {me.streak}</span>}
          </p>
        )}
      </div>
    </div>
  );
}

function Countdown({ value, roomCode, touch }: { value: number; roomCode: string | null; touch: boolean }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-night/55">
      {roomCode && <p className="text-mute">Room {roomCode}</p>}
      <p className="condensed text-xl font-semibold text-ink">Match starts in</p>
      {/* The key restarts the animation for every new number. */}
      <p key={value} className="stencil animate-count tabular text-[clamp(6rem,22vw,13rem)] leading-none text-volt [text-shadow:0_0_40px_rgb(255_197_61/0.5)]">
        {value}
      </p>
      <p className="mt-4 max-w-sm px-6 text-center text-sm text-mute">
        {touch
          ? 'Left thumb drives. Right thumb aims and fires; tap it to fire at the nearest enemy.'
          : 'W A S D to drive, mouse to aim, click or Space to fire. Hold Tab for scores.'}
      </p>
    </div>
  );
}

/** Countdown beeps, the start horn and the end jingle. */
function useMatchSounds(hud: HudState) {
  const last = useRef({ phase: hud.phase, countdown: hud.countdown });
  useEffect(() => {
    const before = last.current;
    if (hud.phase === 'countdown' && hud.countdown !== before.countdown && hud.countdown > 0) sfx.play('countdown');
    if (hud.phase === 'playing' && before.phase === 'countdown') sfx.play('go');
    if (hud.phase === 'ended' && before.phase !== 'ended' && hud.me) sfx.play(hud.me.placement === 1 ? 'win' : 'lose');
    last.current = { phase: hud.phase, countdown: hud.countdown };
  }, [hud.phase, hud.countdown, hud.me]);
}
