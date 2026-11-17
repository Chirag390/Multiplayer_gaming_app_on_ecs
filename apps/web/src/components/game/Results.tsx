import type { Standing } from '@neon-arena/shared';
import { formatNumber, formatRatio, ordinal } from '../../lib/format';
import { TankBadge } from '../Bits';
import { ScoreTable } from '../ScoreTable';
import { RematchAction, type RematchControl } from './RematchAction';

interface ResultsProps {
  standings: Standing[];
  meId: string;
  rematch: RematchControl;
  saveNote?: string | null;
  onRematch: () => void;
  onLeave: () => void;
  leaveLabel?: string;
}

/** The end of a match: who won, how you did, and what next. */
export function Results({ standings, meId, rematch, saveNote, onRematch, onLeave, leaveLabel = 'Leave room' }: ResultsProps) {
  const top = standings[0];
  const winner = top && top.score > 0 ? top : null;
  const mine = standings.find((s) => s.id === meId);
  const won = winner?.id === meId;
  const podium = standings.slice(0, 3);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="results-heading"
      className="absolute inset-0 z-40 overflow-y-auto bg-night/90 backdrop-blur-sm"
    >
      <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-center px-4 py-8">
        <p className="animate-rise text-mute">{winner ? (won ? 'You topped the arena' : `${winner.name} took the match`) : 'Nobody scored'}</p>
        <h2
          id="results-heading"
          className={`stencil animate-rise mt-1 text-6xl sm:text-8xl ${
            won ? 'text-volt [text-shadow:0_0_40px_rgb(255_197_61/0.45)]' : 'text-ink'
          }`}
        >
          {won ? 'Victory' : mine ? `${ordinal(mine.placement)} place` : 'Match over'}
        </h2>

        {mine && (
          <dl className="animate-rise mt-6 grid grid-cols-4 gap-3 [animation-delay:80ms]">
            {(
              [
                ['Score', formatNumber(mine.score), 'text-volt'],
                ['Elims', String(mine.eliminations), 'text-ink'],
                ['Deaths', String(mine.deaths), 'text-ink'],
                ['K/D', formatRatio(mine.deaths === 0 ? mine.eliminations : mine.eliminations / mine.deaths), 'text-ink'],
              ] as const
            ).map(([label, value, tone]) => (
              <div key={label} className="plate-quiet px-3 py-2.5">
                <dt className="text-xs text-mute">{label}</dt>
                <dd className={`stencil tabular text-3xl ${tone}`}>{value}</dd>
              </div>
            ))}
          </dl>
        )}

        {podium.length > 1 && (
          <ol aria-label="Top three" className="animate-rise mt-8 grid grid-cols-3 items-end gap-3 [animation-delay:160ms]">
            {[podium[1], podium[0], podium[2]].map((row, index) =>
              row ? (
                <li key={row.id} className="flex flex-col items-center text-center">
                  <TankBadge color={row.color} size={index === 1 ? 56 : 42} />
                  <span className="mt-2 max-w-full truncate font-semibold">{row.id === meId ? 'You' : row.name}</span>
                  <span className="tabular text-sm text-volt">{formatNumber(row.score)}</span>
                  <span
                    className={`mt-2 grid w-full place-items-center border-t-2 bg-plate/70 ${
                      index === 1 ? 'h-20 border-volt' : index === 0 ? 'h-14 border-ink/40' : 'h-10 border-ink/25'
                    }`}
                  >
                    <span className="stencil text-2xl text-mute">{row.placement}</span>
                  </span>
                </li>
              ) : (
                <li key={`empty-${index}`} />
              ),
            )}
          </ol>
        )}

        <div className="plate animate-rise mt-6 overflow-x-auto p-2 [animation-delay:240ms]">
          <ScoreTable rows={standings} meId={meId} compact />
        </div>

        {saveNote && (
          <p role="status" className="mt-3 text-sm text-mute">
            {saveNote}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <RematchAction rematch={rematch} onRematch={onRematch} />
          <button type="button" className="btn btn-steel" onClick={onLeave}>
            {leaveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
