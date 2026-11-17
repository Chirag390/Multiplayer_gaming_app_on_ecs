import { GAME, type RoomPlayer } from '@neon-arena/shared';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { PlayScreen } from '../components/game/PlayScreen';
import { botPlayers } from '../game/botRoster';
import { LocalMatch } from '../game/LocalMatch';
import { GUEST, readPracticeSettings } from '../game/practice';
import { useDevHandle } from '../lib/useDevHandle';

/** A practice match, full screen. Rematch starts a fresh one with the same settings. */
export default function PracticePlay() {
  const [params] = useSearchParams();
  const settings = useMemo(() => readPracticeSettings(params), [params]);
  const [round, setRound] = useState(1);
  return <PracticeRound key={round} settings={settings} onRematch={() => setRound((r) => r + 1)} />;
}

function PracticeRound({ settings, onRematch }: { settings: ReturnType<typeof readPracticeSettings>; onRematch: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const me: RoomPlayer = user
    ? { id: user.id, name: user.displayName, color: user.avatarColor, isHost: true }
    : { ...GUEST, isHost: true };
  const [match] = useState(
    () =>
      new LocalMatch({
        players: [me, ...botPlayers(settings.bots, me.color)],
        localId: me.id,
        durationSeconds: settings.seconds,
        countdownSeconds: Math.min(3, GAME.MATCH_COUNTDOWN_SECONDS),
        skill: settings.skill,
      }),
  );
  useDevHandle('__neonMatch', match);

  return (
    <PlayScreen
      match={match}
      meId={me.id}
      roomCode={null}
      rematch="host"
      saveNote="Practice matches do not count towards your record."
      lost={null}
      onRematch={onRematch}
      onLeave={() => navigate('/practice')}
      leaveLabel="Leave practice"
    />
  );
}
