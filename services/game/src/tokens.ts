import { TOKEN_AUDIENCE, TOKEN_ISSUER, type GameType } from '@neon-arena/shared';
import { jwtVerify, type JWTPayload } from 'jose';

export interface AccessClaims {
  userId: string;
  username: string;
}

export interface RoomTicketClaims {
  userId: string;
  room: string;
  game: GameType;
  host: boolean;
  maxPlayers: number;
  name: string;
  color: string;
}

export interface TokenVerifier {
  verifyAccess(token: unknown): Promise<AccessClaims | null>;
  verifyRoomTicket(token: unknown): Promise<RoomTicketClaims | null>;
}

/**
 * The game server only ever verifies tokens; it cannot issue them. It shares the
 * signing secret with the API, checks the signature locally, and so never needs
 * to call the API or a database to know who is connecting. That is what makes the
 * two services independently deployable.
 */
export function createTokenVerifier(secret: string): TokenVerifier {
  const key = new TextEncoder().encode(secret);

  async function verify(token: unknown, typ: string): Promise<JWTPayload | null> {
    if (typeof token !== 'string' || token.length > 4000) return null;
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: ['HS256'],
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
      });
      return payload.typ === typ && typeof payload.sub === 'string' ? payload : null;
    } catch {
      return null;
    }
  }

  return {
    async verifyAccess(token) {
      const payload = await verify(token, 'access');
      if (!payload || typeof payload.username !== 'string') return null;
      return { userId: payload.sub!, username: payload.username };
    },
    async verifyRoomTicket(token) {
      const payload = await verify(token, 'room');
      if (!payload || typeof payload.room !== 'string') return null;
      if (payload.game !== 'battle') return null;
      const maxPlayers = Number(payload.max);
      if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 8) return null;
      return {
        userId: payload.sub!,
        room: payload.room,
        game: payload.game,
        host: payload.host === true,
        maxPlayers,
        name: String(payload.name ?? 'Player').slice(0, 40),
        color: /^#[0-9a-fA-F]{6}$/.test(String(payload.color)) ? String(payload.color) : '#3df0ff',
      };
    },
  };
}
