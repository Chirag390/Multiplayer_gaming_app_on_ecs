import { GAME } from '@neon-arena/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { useUser } from '../auth/AuthContext';
import { PlayScreen } from '../components/game/PlayScreen';
import type { RematchControl } from '../components/game/RematchAction';
import { isBotId } from '../game/botRoster';
import { LocalMatch } from '../game/LocalMatch';
import { RoomConnection } from '../game/net/connection';
import { NetMatch } from '../game/net/NetMatch';
import { clearRoomSession, getRoomSession, type RoomSession } from '../game/roomSession';
import { api } from '../lib/api';
import { config } from '../lib/config';
import { useDevHandle } from '../lib/useDevHandle';

/** Local games whose result has already been saved, so a re-render can never save one twice. */
const recorded = new WeakSet<object>();

/**
 * The play screen for a room. There are two ways the match can be running:
 *
 *   Offline preview  the simulation runs in this browser against bots.
 *   Multiplayer      the simulation runs on the game server; this screen sends
 *                    inputs and draws what the server reports.
 *
 * Both end up in PlayScreen. Only the driver differs.
 */
export default function Arena() {
  const { code = '' } = useParams();
  if (config.useMockApi) {
    const session = getRoomSession(code);
    // Opened directly or after a reload: there is no roster in memory, so go back through the lobby.
    return session ? <PreviewRoom session={session} /> : <Navigate to={`/rooms/${code}`} replace />;
  }
  const connection = RoomConnection.get(code);
  // No live connection (direct link, reload, or it dropped): the lobby is where one is made.
  return connection ? <NetRoom connection={connection} /> : <Navigate to={`/rooms/${code}`} replace />;
}

/* ---------- offline preview: a room filled with bots ---------- */

function PreviewRoom({ session }: { session: RoomSession }) {
  const navigate = useNavigate();
  const [round, setRound] = useState(1);
  const leave = () => {
    clearRoomSession(session.code);
    navigate('/dashboard');
  };
  // A new key builds a fresh match (and a fresh canvas) for every rematch.
  return <PreviewRound key={round} session={session} onRematch={() => setRound((r) => r + 1)} onLeave={leave} />;
}

function PreviewRound({ session, onRematch, onLeave }: { session: RoomSession; onRematch: () => void; onLeave: () => void }) {
  const user = useUser();
  const [match] = useState(
    () =>
      new LocalMatch({
        players: session.players,
        localId: user.id,
        durationSeconds: config.matchSeconds,
        countdownSeconds: GAME.MATCH_COUNTDOWN_SECONDS,
      }),
  );
  const phase = useSyncExternalStore(match.subscribe, () => match.getHud().phase);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    if (phase !== 'ended' || recorded.has(match)) return;
    recorded.add(match);
    // Preview only: the browser stores its own result in the mock backend. With a real
    // backend this never happens; the game server decides the result and stores it.
    api
      .recordLocalMatch?.({
        game: 'battle',
        roomCode: session.code,
        durationSeconds: config.matchSeconds,
        players: match.getHud().standings.map((s) => ({
          userId: s.id,
          displayName: s.name,
          avatarColor: s.color,
          eliminations: s.eliminations,
          deaths: s.deaths,
          score: s.score,
          placement: s.placement,
          isBot: isBotId(s.id),
        })),
      })
      .catch(() => setSaveFailed(true));
  }, [phase, match, session.code]);

  useDevHandle('__neonMatch', match);

  return (
    <PlayScreen
      match={match}
      meId={user.id}
      roomCode={session.code}
      rematch={session.isHost ? 'host' : 'bot'}
      saveNote={saveFailed ? 'This result could not be saved to your match history.' : null}
      lost={null}
      onRematch={onRematch}
      onLeave={onLeave}
    />
  );
}

/* ---------- multiplayer: the game server runs the simulation ---------- */

function NetRoom({ connection }: { connection: RoomConnection }) {
  const navigate = useNavigate();
  const user = useUser();
  const room = useSyncExternalStore(connection.subscribe, connection.getState);
  const status = useSyncExternalStore(connection.subscribe, connection.getStatus);
  // The server numbers each game. A new number (first game, or a rematch) remounts the round below.
  const serial = useSyncExternalStore(connection.subscribe, connection.getSerial);

  useEffect(
    () => () => {
      // Leaving this screen for anywhere but this room's own pages gives up the seat.
      if (!window.location.pathname.startsWith(`/rooms/${connection.code}`)) connection.leave();
    },
    [connection],
  );

  const leave = () => {
    connection.leave();
    navigate('/dashboard');
  };
  return (
    <NetRound
      key={serial}
      connection={connection}
      localId={user.id}
      rematch={room.hostId === user.id ? 'host' : 'wait'}
      lost={status === 'closed' ? (connection.lostReason ?? 'The connection to the game server was lost.') : null}
      onRematch={() => void connection.rematch()}
      onLeave={leave}
    />
  );
}

interface NetRoundProps {
  connection: RoomConnection;
  localId: string;
  rematch: RematchControl;
  lost: string | null;
  onRematch: () => void;
  onLeave: () => void;
}

function NetRound({ connection, localId, rematch, lost, onRematch, onLeave }: NetRoundProps) {
  const [match] = useState(() => new NetMatch(connection, localId, connection.getState().players));
  useEffect(() => match.attach(), [match]);
  useDevHandle('__neonMatch', match);
  return (
    <PlayScreen
      match={match}
      meId={localId}
      roomCode={connection.code}
      rematch={rematch}
      lost={lost}
      onRematch={onRematch}
      onLeave={onLeave}
    />
  );
}
