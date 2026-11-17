import { useState } from 'react';
import { botPlayers } from './botRoster';
import { LocalMatch } from './LocalMatch';
import PhaserGame from './PhaserGame';

/**
 * The landing page backdrop: seven bots playing a real match that never ends,
 * like the attract mode on an arcade cabinet. Nothing here is a recording.
 */
export default function AttractArena() {
  const [match] = useState(
    () =>
      new LocalMatch({
        players: botPlayers(7),
        localId: null,
        durationSeconds: Number.POSITIVE_INFINITY,
        countdownSeconds: 0,
        skill: 'hard',
      }),
  );
  return <PhaserGame driver={match} spectate />;
}
