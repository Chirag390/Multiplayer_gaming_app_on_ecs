import { GAME, type RoomInfo, type RoomPlayer } from '@neon-arena/shared';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { useUser } from '../auth/AuthContext';
import { PageHeader, TankBadge } from '../components/Bits';
import { ErrorNote, Loading } from '../components/Feedback';
import { botPlayers } from '../game/botRoster';
import { RoomConnection } from '../game/net/connection';
import { setRoomSession } from '../game/roomSession';
import { api } from '../lib/api';
import { config } from '../lib/config';
import { useAsync } from '../lib/useAsync';

export default function Lobby() {
  const { code = '' } = useParams();
  // With a real backend the roster comes live from the game server; in practice mode bots fill the room.
  return config.useMockApi ? <PracticeLobby code={code} /> : <NetLobby key={code} code={code} />;
}

function RoomUnavailable({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Room not available" />
      {children}
      <p className="mt-6 flex flex-wrap gap-3">
        <Link to="/rooms/join" className="btn btn-primary">
          Enter a different code
        </Link>
        <Link to="/rooms/new" className="btn btn-steel">
          Host a room
        </Link>
      </p>
    </div>
  );
}

/* ---------- the lobby screen itself, shared by both modes ---------- */

interface LobbyViewProps {
  code: string;
  maxPlayers: number;
  players: RoomPlayer[];
  meId: string;
  isHost: boolean;
  /** One line under the buttons saying what the room is waiting for. */
  status: string;
  /** Extra sentence under the room code. */
  note?: string;
  error?: string | null;
  onStart: () => void;
  onLeave: () => void;
}

function LobbyView({ code, maxPlayers, players, meId, isHost, status, note, error, onStart, onLeave }: LobbyViewProps) {
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const canStart = players.length >= GAME.ROOM_MIN_PLAYERS;
  const slots = Array.from({ length: maxPlayers }, (_, index) => players[index] ?? null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function copy(what: 'code' | 'link') {
    try {
      await navigator.clipboard.writeText(what === 'code' ? code : `${window.location.origin}/rooms/${code}`);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard access can be blocked. The code is on screen in large type, so nothing is lost.
    }
  }

  async function share() {
    try {
      await navigator.share({ title: 'Neon Arena', text: `Join my tank battle. Room code ${code}`, url: `${window.location.origin}/rooms/${code}` });
    } catch {
      // Dismissed, or sharing is not allowed here.
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Lobby" lead={`${GAME.MATCH_DURATION_SECONDS / 60}-minute free-for-all. Most eliminations wins.`} />

      <div className="grid gap-4 md:grid-cols-[5fr_7fr]">
        <section aria-labelledby="code-heading" className="plate p-6">
          <h2 id="code-heading" className="text-base font-medium text-mute [font-stretch:100%]">
            Room code
          </h2>
          <p className="stencil mt-3 text-[clamp(3rem,12vw,4.5rem)] tracking-[0.1em] text-volt">{code}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className="btn btn-steel" onClick={() => void copy('code')}>
              {copied === 'code' ? 'Copied' : 'Copy code'}
            </button>
            {canShare ? (
              <button type="button" className="btn btn-steel" onClick={() => void share()}>
                Share invite
              </button>
            ) : (
              <button type="button" className="btn btn-steel" onClick={() => void copy('link')}>
                {copied === 'link' ? 'Link copied' : 'Copy link'}
              </button>
            )}
          </div>
          <p className="mt-5 text-sm text-mute">Friends type this code in Join a room, or open the link.{note && ` ${note}`}</p>
        </section>

        <section aria-labelledby="roster-heading" className="plate p-6">
          <h2 id="roster-heading" className="flex items-baseline justify-between text-2xl">
            Tanks
            <span className="tabular text-base font-medium text-mute [font-stretch:100%]">
              {players.length} of {maxPlayers}
            </span>
          </h2>
          <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-2">
            {slots.map((player, index) =>
              player ? (
                <li key={player.id} className="animate-rise flex items-center gap-3 rounded-sm border border-seam bg-night/60 px-3 py-2.5">
                  <TankBadge color={player.color} size={30} />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{player.name}</span>
                    <span className="block text-xs text-mute">
                      {[player.isHost && 'Host', player.id === meId && 'You', player.isBot && 'Bot'].filter(Boolean).join(', ') || 'Ready'}
                    </span>
                  </span>
                </li>
              ) : (
                <li key={`open-${index}`} className="flex items-center gap-3 rounded-sm border border-dashed border-seam/70 px-3 py-2.5 text-mute/70">
                  <span aria-hidden="true" className="grid size-[30px] place-items-center rounded-full border border-dashed border-seam" />
                  Open
                </li>
              ),
            )}
          </ul>
        </section>
      </div>

      {error && (
        <div className="mt-6">
          <ErrorNote error={error} />
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {isHost && (
          <button type="button" className="btn btn-primary btn-big" onClick={onStart} disabled={!canStart}>
            Start match
          </button>
        )}
        <button type="button" className="btn btn-danger btn-big" onClick={onLeave}>
          Leave
        </button>
        <p role="status" className="flex items-center gap-2 text-mute">
          {!canStart && <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-volt" />}
          {status}
        </p>
      </div>
    </div>
  );
}

/* ---------- multiplayer: the roster is whoever is really connected ---------- */

function NetLobby({ code }: { code: string }) {
  const [connection, setConnection] = useState<RoomConnection | null>(() => RoomConnection.get(code));
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (connection) return;
    let cancelled = false;
    RoomConnection.open(code).then(
      (opened) => {
        if (!cancelled) setConnection(opened);
      },
      (error: unknown) => {
        if (!cancelled) setFailure(error instanceof Error ? error.message : 'Could not join the room. Try again.');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [code, connection]);

  if (failure) {
    return (
      <RoomUnavailable>
        <ErrorNote error={failure} />
      </RoomUnavailable>
    );
  }
  if (!connection) return <Loading label="Connecting to the room" />;
  return <NetLobbyRoom connection={connection} />;
}

function NetLobbyRoom({ connection }: { connection: RoomConnection }) {
  const user = useUser();
  const navigate = useNavigate();
  const room = useSyncExternalStore(connection.subscribe, connection.getState);
  const status = useSyncExternalStore(connection.subscribe, connection.getStatus);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      // Leaving the lobby for anywhere but this room's own pages gives up the seat.
      if (!window.location.pathname.startsWith(`/rooms/${connection.code}`)) connection.leave();
    },
    [connection],
  );

  if (status === 'closed') {
    return (
      <RoomUnavailable>
        <ErrorNote error={connection.lostReason ?? 'The connection to the game server was lost.'} />
      </RoomUnavailable>
    );
  }
  // The host pressed Start (or a game is already running): everyone moves to the play screen together.
  if (room.status === 'countdown' || room.status === 'playing') {
    return <Navigate to={`/rooms/${room.code}/play`} replace />;
  }

  const isHost = room.hostId === user.id;
  const hostName = room.players.find((p) => p.isHost)?.name ?? 'the host';
  const enough = room.players.length >= GAME.ROOM_MIN_PLAYERS;

  async function start() {
    setError(null);
    const answer = room.status === 'ended' ? await connection.rematch() : await connection.start();
    if (!answer.ok) setError(answer.message);
  }

  return (
    <LobbyView
      code={room.code}
      maxPlayers={room.maxPlayers}
      players={room.players}
      meId={user.id}
      isHost={isHost}
      error={error}
      status={
        !enough
          ? 'Waiting for a second player. Share the code.'
          : isHost
            ? 'Start whenever you are ready.'
            : `Waiting for ${hostName} to start the game.`
      }
      onStart={() => void start()}
      onLeave={() => {
        connection.leave();
        navigate('/dashboard');
      }}
    />
  );
}

/* ---------- practice: no server, bots fill the room ---------- */

/** How many players practice fills a room to. Six keeps the arena busy without being chaos. */
const PRACTICE_FILL = 6;
const BOT_ARRIVAL_MS = 900;
const BOT_HOST_START_MS = 4000;

function PracticeLobby({ code }: { code: string }) {
  const room = useAsync(() => api.getRoom(code), `room:${code}`);
  if (room.error) {
    return (
      <RoomUnavailable>
        <ErrorNote error={room.error} />
      </RoomUnavailable>
    );
  }
  if (!room.data) return <Loading label="Opening the room" />;
  return <PracticeLobbyRoom key={room.data.code} room={room.data} />;
}

function PracticeLobbyRoom({ room }: { room: RoomInfo }) {
  const user = useUser();
  const navigate = useNavigate();
  const isHost = room.hostId === user.id;

  // Bots walk in one by one to show how the lobby behaves as a roster changes.
  const bots = useMemo(() => botPlayers(room.maxPlayers - 1, user.avatarColor), [room.maxPlayers, user.avatarColor]);
  const fillTo = Math.min(room.maxPlayers, PRACTICE_FILL) - 1;
  const [botCount, setBotCount] = useState(isHost ? 0 : 1);

  const players = useMemo<RoomPlayer[]>(() => {
    const me: RoomPlayer = { id: user.id, name: user.displayName, color: user.avatarColor, isHost };
    const others = bots.slice(0, botCount).map((bot, index) => ({ ...bot, isHost: !isHost && index === 0 }));
    return isHost ? [me, ...others] : [...others, me];
  }, [bots, botCount, isHost, user]);

  useEffect(() => {
    if (botCount >= fillTo) return;
    const timer = setTimeout(() => setBotCount((count) => count + 1), BOT_ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [botCount, fillTo]);

  const hostName = players.find((p) => p.isHost)?.name ?? 'The host';
  const roomIsFull = botCount >= fillTo;

  function startMatch() {
    setRoomSession({ code: room.code, game: room.game, players, isHost });
    navigate(`/rooms/${room.code}/play`);
  }

  // In a bot-hosted room the bot presses Start once everyone is in.
  useEffect(() => {
    if (isHost || !roomIsFull) return;
    const timer = setTimeout(() => {
      setRoomSession({ code: room.code, game: room.game, players, isHost });
      navigate(`/rooms/${room.code}/play`);
    }, BOT_HOST_START_MS);
    return () => clearTimeout(timer);
  }, [isHost, roomIsFull, room.code, room.game, players, navigate]);

  return (
    <LobbyView
      code={room.code}
      maxPlayers={room.maxPlayers}
      players={players}
      meId={user.id}
      isHost={isHost}
      note="In this offline preview, bots take the open places."
      status={
        isHost
          ? players.length >= GAME.ROOM_MIN_PLAYERS
            ? 'Start whenever you are ready.'
            : 'The game needs at least two players.'
          : roomIsFull
            ? `${hostName} is starting the game.`
            : `Waiting for ${hostName} to start the game.`
      }
      onStart={startMatch}
      onLeave={() => navigate('/dashboard')}
    />
  );
}
