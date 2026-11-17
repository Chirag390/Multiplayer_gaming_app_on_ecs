/**
 * Socket.IO event names (docs/05-realtime-protocol.md).
 * The game server and the browser both import these, so a renamed event is a
 * compile error on both sides instead of a silent runtime mismatch.
 */
export const CLIENT_EVENTS = {
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  MATCH_START: 'match:start',
  MATCH_REMATCH: 'match:rematch',
  PLAYER_INPUT: 'player:input',
  NET_PING: 'net:ping',
} as const;

export const SERVER_EVENTS = {
  ROOM_STATE: 'room:state',
  PLAYER_JOINED: 'player:joined',
  PLAYER_LEFT: 'player:left',
  MATCH_COUNTDOWN: 'match:countdown',
  MATCH_STARTED: 'match:started',
  STATE_SNAPSHOT: 'state:snapshot',
  PLAYER_HIT: 'player:hit',
  PLAYER_ELIMINATED: 'player:eliminated',
  PLAYER_RESPAWNED: 'player:respawned',
  SCORE_UPDATE: 'score:update',
  PLAYER_PICKUP: 'player:pickup',
  MATCH_END: 'match:end',
  SERVER_SHUTDOWN: 'server:shutdown',
  ERROR_GAME: 'error:game',
} as const;
