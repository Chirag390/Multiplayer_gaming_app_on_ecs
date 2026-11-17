import { createHash, randomBytes } from 'node:crypto';
import { TOKEN_AUDIENCE as AUDIENCE, TOKEN_ISSUER as ISSUER, type GameType } from '@neon-arena/shared';
import { jwtVerify, SignJWT } from 'jose';
import type { Config } from '../config';

export interface AccessClaims {
  userId: string;
  username: string;
}

/**
 * Everything the game server needs to seat a player, so it never has to call the API or
 * read the API's storage: who they are, which room, which game, and how they appear.
 */
export interface RoomTicketClaims {
  userId: string;
  room: string;
  game: GameType;
  host: boolean;
  maxPlayers: number;
  name: string;
  color: string;
}

export interface TokenService {
  signAccess(user: { id: string; username: string }): Promise<string>;
  /** Resolves to null for a token that is missing, malformed, expired, forged, or of the wrong type. */
  verifyAccess(token: string): Promise<AccessClaims | null>;
  signRoomTicket(claims: RoomTicketClaims): Promise<string>;
  verifyRoomTicket(token: string): Promise<RoomTicketClaims | null>;
  /** A new random refresh token and the hash that is stored in its place. */
  newRefreshToken(): { token: string; hash: string };
  hashRefreshToken(token: string): string;
}

/**
 * Three kinds of token, all described in docs/04-api-contract.md:
 *
 * - Access token: a signed JWT, valid for minutes. Any service holding the secret can
 *   check it without calling the database, which is why the game server (Phase 4) can
 *   authenticate sockets on its own.
 * - Room ticket: a signed JWT valid for one minute, proving the API admitted this user
 *   to this room.
 * - Refresh token: not a JWT. A long random string whose SHA-256 is stored server-side,
 *   so it can be revoked. It only ever travels in an httpOnly cookie.
 *
 * Every JWT carries a `typ` claim and verification insists on the expected one, so a
 * room ticket can never be replayed as an access token.
 */
export function createTokenService(
  config: Pick<Config, 'jwtAccessSecret' | 'jwtAccessTtl' | 'roomTicketTtlSeconds'>,
): TokenService {
  const key = new TextEncoder().encode(config.jwtAccessSecret);

  async function verify(token: string, typ: string) {
    try {
      // Pinning the algorithm stops a forged token from choosing a weaker one (or "none").
      const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
      return payload.typ === typ && typeof payload.sub === 'string' ? payload : null;
    } catch {
      return null;
    }
  }

  function sign(claims: Record<string, unknown>, subject: string, expiresIn: string) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(subject)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(key);
  }

  function hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  return {
    signAccess: (user) => sign({ typ: 'access', username: user.username }, user.id, config.jwtAccessTtl),

    async verifyAccess(token) {
      const payload = await verify(token, 'access');
      if (!payload || typeof payload.username !== 'string') return null;
      return { userId: payload.sub!, username: payload.username };
    },

    signRoomTicket: (claims) =>
      sign(
        {
          typ: 'room',
          room: claims.room,
          game: claims.game,
          host: claims.host,
          max: claims.maxPlayers,
          name: claims.name,
          color: claims.color,
        },
        claims.userId,
        `${config.roomTicketTtlSeconds}s`,
      ),

    async verifyRoomTicket(token) {
      const payload = await verify(token, 'room');
      if (!payload || typeof payload.room !== 'string') return null;
      if (payload.game !== 'battle') return null;
      return {
        userId: payload.sub!,
        room: payload.room,
        game: payload.game,
        host: payload.host === true,
        maxPlayers: Number(payload.max),
        name: String(payload.name ?? ''),
        color: String(payload.color ?? ''),
      };
    },

    newRefreshToken() {
      const token = randomBytes(32).toString('base64url');
      return { token, hash: hashRefreshToken(token) };
    },

    hashRefreshToken,
  };
}
