import { BotHostRematch } from '../BotHostRematch';

/** Who may start the next game from the results screen. */
export type RematchControl = 'host' | 'bot' | 'wait';

/** The control that starts the next game: a button for the host, a notice for everyone else. */
export function RematchAction({ rematch, onRematch }: { rematch: RematchControl; onRematch: () => void }) {
  if (rematch === 'host') {
    return (
      <button type="button" className="btn btn-primary btn-big" onClick={onRematch} autoFocus>
        Play again
      </button>
    );
  }
  if (rematch === 'bot') return <BotHostRematch onRematch={onRematch} />;
  return (
    <p role="status" className="text-mute">
      Waiting for the host to start a rematch
    </p>
  );
}
