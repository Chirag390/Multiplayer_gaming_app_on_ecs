import { useEffect, useState } from 'react';

const WAIT_SECONDS = 8;

/** In a bot-hosted practice room the bot calls the rematch after a short wait. */
export function BotHostRematch({ onRematch }: { onRematch: () => void }) {
  const [secondsLeft, setSecondsLeft] = useState(WAIT_SECONDS);

  useEffect(() => {
    if (secondsLeft <= 0) {
      onRematch();
      return;
    }
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft, onRematch]);

  return (
    <p role="status" className="text-mute">
      The host starts a rematch in {secondsLeft}
    </p>
  );
}
