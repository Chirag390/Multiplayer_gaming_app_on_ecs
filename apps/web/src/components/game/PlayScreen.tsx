import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link } from 'react-router';
import { TouchInput } from '../../game/controls';
import type { BattleDriver } from '../../game/drivers';
import PhaserGame from '../../game/PhaserGame';
import { sfx } from '../../game/sfx';
import { useIsTouch } from '../../lib/useIsTouch';
import { GameHud } from './GameHud';
import { Results } from './Results';
import type { RematchControl } from './RematchAction';
import { TouchControls } from './TouchControls';

interface PlayScreenProps {
  match: BattleDriver;
  meId: string;
  /** Shown during the countdown for an online room; null in practice. */
  roomCode: string | null;
  rematch: RematchControl;
  /** A line under the results, e.g. that a practice result is not saved. */
  saveNote?: string | null;
  /** Set when the connection to the game server has gone; the text says why. */
  lost: string | null;
  onRematch: () => void;
  onLeave: () => void;
  leaveLabel?: string;
}

/**
 * The whole screen during a match: the arena, the HUD over it, the thumb sticks
 * on a touch screen, and the results at the end. Nothing scrolls, and on a phone
 * the page itself never moves under the player's thumbs.
 */
export function PlayScreen({ match, meId, roomCode, rematch, saveNote, lost, onRematch, onLeave, leaveLabel }: PlayScreenProps) {
  const hud = useSyncExternalStore(match.subscribe, match.getHud);
  const isTouch = useIsTouch();
  const [touch] = useState(() => new TouchInput());
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu((open) => !open);
      if (event.key === 'm' || event.key === 'M') sfx.setMuted(!sfx.muted);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The page behind must not scroll or bounce while thumbs are on the glass.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <div className="fixed inset-0 touch-none overflow-hidden bg-night select-none">
      <div className="absolute inset-0">
        <PhaserGame driver={match} touch={isTouch ? touch : null} />
      </div>

      {isTouch && hud.phase !== 'ended' && <TouchControls input={touch} />}
      <GameHud hud={hud} meId={meId} touch={isTouch} roomCode={roomCode} onMenu={() => setMenu(true)} />
      {isTouch && <RotateHint />}

      {hud.phase === 'ended' && !lost && (
        <Results
          standings={hud.standings}
          meId={meId}
          rematch={rematch}
          saveNote={saveNote}
          onRematch={onRematch}
          onLeave={onLeave}
          leaveLabel={leaveLabel}
        />
      )}
      {menu && !lost && <PauseMenu onClose={() => setMenu(false)} onLeave={onLeave} leaveLabel={leaveLabel} touch={isTouch} />}
      {lost && <ConnectionLost reason={lost} />}
    </div>
  );
}

function PauseMenu({ onClose, onLeave, leaveLabel = 'Leave room', touch }: { onClose: () => void; onLeave: () => void; leaveLabel?: string; touch: boolean }) {
  const muted = useSyncExternalStore(sfx.subscribe, sfx.getMuted);
  const canFullscreen = typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;
  return (
    <Overlay labelledBy="menu-heading">
      <h2 id="menu-heading" className="text-3xl">
        Menu
      </h2>
      <p className="mt-1 text-sm text-mute">The match keeps running while this is open.</p>
      <div className="mt-6 grid gap-3">
        <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
          Back to the fight
        </button>
        <button type="button" className="btn btn-steel" onClick={() => sfx.setMuted(!muted)}>
          {muted ? 'Turn sound on' : 'Turn sound off'}
        </button>
        {canFullscreen && (
          <button type="button" className="btn btn-steel" onClick={() => void toggleFullscreen()}>
            {document.fullscreenElement ? 'Leave full screen' : 'Full screen'}
          </button>
        )}
        <button type="button" className="btn btn-danger" onClick={onLeave}>
          {leaveLabel}
        </button>
      </div>
      {!touch && (
        <dl className="mt-6 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm [@media(max-height:600px)]:hidden">
          <dt className="flex gap-1">
            <kbd className="key">W</kbd>
            <kbd className="key">A</kbd>
            <kbd className="key">S</kbd>
            <kbd className="key">D</kbd>
          </dt>
          <dd className="text-mute">Drive</dd>
          <dt>
            <kbd className="key">Mouse</kbd>
          </dt>
          <dd className="text-mute">Aim, click to fire</dd>
          <dt>
            <kbd className="key">Space</kbd>
          </dt>
          <dd className="text-mute">Fire</dd>
          <dt>
            <kbd className="key">Tab</kbd>
          </dt>
          <dd className="text-mute">Hold for the scoreboard</dd>
          <dt>
            <kbd className="key">M</kbd>
          </dt>
          <dd className="text-mute">Sound on or off</dd>
        </dl>
      )}
    </Overlay>
  );
}

async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    // Phones can hold landscape once in full screen. Not every browser allows it.
    const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await orientation.lock?.('landscape').catch(() => undefined);
  } catch {
    // Full screen refused (an iPhone, or a browser setting): the game still works as it is.
  }
}

/** A phone held upright shows a narrow strip of arena. Suggest turning it. */
function RotateHint() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[22%] z-30 hidden justify-center px-6 portrait:flex">
      <div className="pointer-events-auto flex items-center gap-3 rounded-sm border border-volt/40 bg-night/90 px-4 py-3 text-sm">
        <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--color-volt)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="7" y="2" width="10" height="17" rx="2" />
          <path d="M20 14a8 8 0 01-8 8M17 22h-5v-5" />
        </svg>
        <span>Turn your phone sideways for the full arena.</span>
        <button type="button" className="ml-1 font-semibold text-volt" onClick={() => setDismissed(true)}>
          OK
        </button>
      </div>
    </div>
  );
}

function Overlay({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={labelledBy} className="absolute inset-0 z-50 flex overflow-y-auto bg-night/80 p-4 backdrop-blur-sm">
      <div className="plate m-auto w-full max-w-sm p-6">{children}</div>
    </div>
  );
}

/** Shown over the canvas when the link to the game server is gone. Says what happened and where to go. */
export function ConnectionLost({ reason }: { reason: string }) {
  return (
    <div role="alertdialog" aria-labelledby="lost-heading" className="absolute inset-0 z-50 flex items-center justify-center bg-night/85 p-4">
      <div className="plate w-full max-w-md p-6">
        <h2 id="lost-heading" className="text-3xl">
          Disconnected
        </h2>
        <p className="mt-2 text-mute">{reason}</p>
        <Link to="/dashboard" className="btn btn-primary mt-6">
          Back to the hangar
        </Link>
      </div>
    </div>
  );
}
