import { GAME, type PickupKind } from '@neon-arena/shared';
import { lazy, Suspense } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { PreviewNotice } from '../components/AppShell';
import { PickupIcon, TankBadge, Wordmark } from '../components/Bits';
import { practiceQuery, PRACTICE_DEFAULTS } from '../game/practice';
import { config } from '../lib/config';
import { useReducedMotion } from '../lib/useReducedMotion';

// Loaded after the page is visible: the headline never waits for the game engine.
const AttractArena = lazy(() => import('../game/AttractArena'));

const MINUTES = GAME.MATCH_DURATION_SECONDS / 60;
const PLAY_NOW = `/practice/play?${practiceQuery(PRACTICE_DEFAULTS)}`;

const PICKUPS: { kind: PickupKind; name: string; body: string }[] = [
  { kind: 'spread', name: 'Spread shot', body: 'Three shells per trigger pull. It sits in the centre bunker, so you have to go in and take it.' },
  { kind: 'shield', name: 'Shield', body: `Soaks up the next ${GAME.SHIELD_POINTS} damage. Arrive with one and win the duel.` },
  { kind: 'rapid', name: 'Rapid fire', body: `Doubles your rate of fire for ${GAME.POWERUP_DURATION_MS / 1000} seconds. Short, brutal, decisive.` },
  { kind: 'repair', name: 'Repair', body: `Restores ${GAME.REPAIR_AMOUNT} armour. Only taken when you are damaged, so it is there when you need it.` },
];

const STEPS = [
  { title: 'Open a room', body: 'One click gives you a six-character code. Pick how many tanks can join, up to eight.' },
  { title: 'Send the code', body: 'Friends join from any browser, on a laptop or a phone. The lobby fills as they arrive.' },
  { title: 'Fight', body: `${MINUTES} minutes. Every elimination is ${GAME.SCORE_PER_ELIMINATION} points, and the scores go on the leaderboard.` },
];

export default function Landing() {
  const { user } = useAuth();
  const reducedMotion = useReducedMotion();

  return (
    <div className="min-h-dvh overflow-x-clip">
      <section className="relative isolate flex min-h-[88svh] flex-col overflow-hidden border-b border-seam lg:min-h-[100svh]">
        {/* The live arena, sized to cover the hero at any screen shape. */}
        <div aria-hidden="true" className="absolute inset-0 -z-20 bg-[radial-gradient(ellipse_at_70%_40%,#13213a,transparent_70%)]">
          {!reducedMotion && (
            <div className="absolute top-1/2 left-1/2 aspect-video w-[max(100%,calc(100svh*16/9))] -translate-x-1/2 -translate-y-1/2 lg:w-[max(100%,calc(100svh*16/9))]">
              <Suspense fallback={null}>
                <AttractArena />
              </Suspense>
            </div>
          )}
        </div>
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-r from-night via-night/80 to-night/5 max-lg:via-night/70" />
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 -z-10 h-48 bg-linear-to-t from-night to-transparent" />

        <header className="mx-auto flex w-full max-w-7xl items-center gap-4 px-5 py-5">
          <Wordmark to={null} className="text-2xl sm:text-3xl" />
          <nav aria-label="Main" className="ml-auto flex items-center gap-1 sm:gap-3">
            <Link to="/leaderboard" className="hidden px-3 py-2 font-medium text-mute hover:text-ink sm:block">
              Leaderboard
            </Link>
            {user ? (
              <Link to="/dashboard" className="btn btn-steel min-h-10 px-4 text-base">
                <TankBadge color={user.avatarColor} size={22} />
                Hangar
              </Link>
            ) : (
              <Link to="/login" className="btn btn-steel min-h-10 px-4 text-base">
                Log in
              </Link>
            )}
          </nav>
        </header>

        <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col justify-end px-5 pb-14 sm:justify-center sm:pb-20">
          <h1 className="animate-rise text-[clamp(3.2rem,9vw,7.75rem)] leading-[0.9] font-extrabold [font-stretch:72%]">
            <span className="block">Eight tanks.</span>
            <span className="block">One arena.</span>
            <span className="block whitespace-nowrap text-ion">Three minutes.</span>
          </h1>
          <p className="animate-rise mt-6 max-w-[46ch] text-lg text-ink/85 [animation-delay:90ms] sm:text-xl">
            A real-time tank battle in your browser. Fight friends in a private room or bots right now, fight over
            power-ups, and chain eliminations up the leaderboard. Plays on a phone too.
          </p>
          <div className="animate-rise mt-9 flex flex-wrap items-center gap-3 [animation-delay:180ms]">
            <Link to={PLAY_NOW} className="btn btn-primary btn-big">
              Play now
            </Link>
            <Link to={user ? '/rooms/new' : '/register'} className="btn btn-steel btn-big">
              {user ? 'Create a room' : 'Sign up to play friends'}
            </Link>
          </div>
          <p className="animate-rise mt-5 text-sm text-mute [animation-delay:260ms]">
            No download and no sign-up to try it.
            {!reducedMotion && ' Behind this text, seven bots are fighting a live match.'}
          </p>
        </div>
      </section>

      <main>
        <section aria-labelledby="pickups-heading" className="mx-auto max-w-7xl px-5 py-20 sm:py-28">
          <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
            <div>
              <h2 id="pickups-heading" className="text-4xl sm:text-6xl">
                Four pads decide every fight
              </h2>
              <p className="mt-5 max-w-[44ch] text-lg text-mute">
                Power-ups sit on fixed pads and come back on a timer, so the arena has a rhythm. Learn when they return
                and you will always arrive first.
              </p>
            </div>
            <ul className="grid gap-px overflow-hidden rounded-sm border border-seam bg-seam sm:grid-cols-2">
              {PICKUPS.map((pickup) => (
                <li key={pickup.kind} className="bg-hull p-6">
                  <PickupIcon kind={pickup.kind} size={40} />
                  <h3 className="mt-4 text-2xl">{pickup.name}</h3>
                  <p className="mt-2 text-mute">{pickup.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="steps-heading" className="border-y border-seam bg-hull/60">
          <div className="mx-auto max-w-7xl px-5 py-20 sm:py-24">
            <h2 id="steps-heading" className="text-4xl sm:text-5xl">
              Play your friends in under a minute
            </h2>
            <ol className="mt-12 grid gap-10 md:grid-cols-3">
              {STEPS.map((step, index) => (
                <li key={step.title} className="relative pl-16">
                  <span aria-hidden="true" className="stencil absolute top-0 left-0 text-6xl text-volt/90">
                    {index + 1}
                  </span>
                  <h3 className="text-2xl">{step.title}</h3>
                  <p className="mt-2 max-w-[36ch] text-mute">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="controls-heading" className="mx-auto max-w-7xl px-5 py-20 sm:py-28">
          <h2 id="controls-heading" className="text-4xl sm:text-5xl">
            Keyboard or thumbs
          </h2>
          <div className="mt-10 grid gap-6 lg:grid-cols-2">
            <article className="plate p-6 sm:p-8">
              <h3 className="text-2xl">Keyboard and mouse</h3>
              <dl className="mt-6 grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-4">
                <dt className="flex gap-1.5">
                  {['W', 'A', 'S', 'D'].map((key) => (
                    <kbd key={key} className="key">
                      {key}
                    </kbd>
                  ))}
                </dt>
                <dd>Drive. The hull turns to follow you.</dd>
                <dt>
                  <kbd className="key">Mouse</kbd>
                </dt>
                <dd>Aim the turret on its own.</dd>
                <dt className="flex gap-1.5">
                  <kbd className="key">Click</kbd>
                  <kbd className="key">Space</kbd>
                </dt>
                <dd>Fire.</dd>
                <dt>
                  <kbd className="key">Tab</kbd>
                </dt>
                <dd>Hold for the scoreboard.</dd>
              </dl>
            </article>
            <article className="plate p-6 sm:p-8">
              <h3 className="text-2xl">Phone and tablet</h3>
              <div aria-hidden="true" className="relative mt-6 aspect-[16/7] overflow-hidden rounded-md border border-seam bg-night">
                <div className="absolute inset-0 bg-[linear-gradient(to_right,rgb(34_49_77/0.35)_1px,transparent_1px),linear-gradient(to_bottom,rgb(34_49_77/0.35)_1px,transparent_1px)] bg-[size:28px_28px]" />
                <div className="absolute bottom-[14%] left-[10%] grid size-20 place-items-center rounded-full border-2 border-white/25">
                  <div className="size-9 translate-x-3 -translate-y-2 rounded-full bg-ion/80 shadow-[0_0_18px_rgb(54_226_255/0.7)]" />
                </div>
                <div className="absolute right-[10%] bottom-[14%] grid size-20 place-items-center rounded-full border-2 border-danger/40">
                  <div className="size-9 -translate-x-3 -translate-y-3 rounded-full bg-danger/80 shadow-[0_0_18px_rgb(255_71_102/0.7)]" />
                </div>
                <TankBadge color="#36e2ff" size={44} className="absolute top-[30%] left-[46%]" />
              </div>
              <ul className="mt-6 space-y-2">
                <li>
                  <span className="font-semibold text-ion">Left thumb</span> drives, wherever it lands.
                </li>
                <li>
                  <span className="font-semibold text-danger">Right thumb</span> aims and fires. Aim snaps onto a tank
                  you are nearly pointing at.
                </li>
                <li>
                  <span className="font-semibold text-ink">Tap right</span> to fire at the nearest enemy in sight.
                </li>
              </ul>
            </article>
          </div>
        </section>

        <section aria-labelledby="cta-heading" className="relative overflow-hidden border-t border-seam">
          <div aria-hidden="true" className="hazard h-2.5" />
          <div className="mx-auto flex max-w-7xl flex-col items-start gap-6 px-5 py-20 sm:flex-row sm:items-center sm:justify-between">
            <h2 id="cta-heading" className="text-4xl sm:text-6xl">
              The arena is open.
            </h2>
            <Link to={PLAY_NOW} className="btn btn-primary btn-big">
              Play now
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-seam">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-3 px-5 py-8 text-sm text-mute">
          <Wordmark className="text-xl" />
          <Link to="/practice" className="hover:text-ink">
            Practice
          </Link>
          <Link to="/leaderboard" className="hover:text-ink">
            Leaderboard
          </Link>
          <Link to={user ? '/dashboard' : '/register'} className="hover:text-ink">
            {user ? 'Hangar' : 'Create an account'}
          </Link>
        </div>
      </footer>
      {config.useMockApi && <PreviewNotice />}
    </div>
  );
}
