import { GAME, type PickupKind, type PlayerState, type Standing } from '@neon-arena/shared';

export type MatchPhase = 'countdown' | 'playing' | 'ended';

export interface FeedItem {
  id: number;
  killerName: string;
  killerColor: string;
  victimName: string;
  victimColor: string;
  /** The local player is the killer or the victim: the line is highlighted. */
  involvesMe: boolean;
}

export type CalloutTone = 'ion' | 'plasma' | 'volt';

/** A short announcement in the middle of the screen: "Double kill", "Shield up". */
export interface Callout {
  id: number;
  text: string;
  detail?: string;
  tone: CalloutTone;
}

export interface MeHud {
  hp: number;
  shield: number;
  alive: boolean;
  respawnIn: number;
  /** Milliseconds of each timed power-up left; 0 when not active. */
  rapidMs: number;
  spreadMs: number;
  shieldMs: number;
  streak: number;
  eliminations: number;
  deaths: number;
  score: number;
  placement: number;
  /** Who eliminated the local player most recently, while they wait to respawn. */
  killedBy: { name: string; color: string } | null;
}

/** Everything the React HUD needs. A new object is published only when something visible changed. */
export interface HudState {
  phase: MatchPhase;
  /** Whole seconds left in the pre-match countdown. */
  countdown: number;
  /** Seconds left in the match. */
  secondsLeft: number;
  standings: Standing[];
  me: MeHud | null;
  feed: FeedItem[];
  callouts: Callout[];
}

const FEED_LENGTH = 5;
const FEED_LIFETIME_MS = 6000;
const CALLOUT_LIFETIME_MS = 1800;
const MULTI_KILL_WINDOW_MS = 3500;

const MULTI_KILLS: Record<number, string> = { 2: 'Double kill', 3: 'Triple kill', 4: 'Quad kill' };
const STREAKS: Record<number, string> = { 3: 'Killing spree', 5: 'Rampage', 8: 'Unstoppable', 12: 'Untouchable' };

const PICKUP_CALLOUTS: Record<PickupKind, { text: string; detail: string }> = {
  repair: { text: 'Repaired', detail: `+${GAME.REPAIR_AMOUNT} armour` },
  rapid: { text: 'Rapid fire', detail: `${GAME.POWERUP_DURATION_MS / 1000} seconds` },
  shield: { text: 'Shield up', detail: `${GAME.SHIELD_POINTS} points` },
  spread: { text: 'Spread shot', detail: `${GAME.POWERUP_DURATION_MS / 1000} seconds` },
};

interface Named {
  name: string;
  color: string;
}

/**
 * Turns game events into the kill feed and the callouts. Used by both drivers
 * (practice and online), so the two always announce the same things. Times are
 * from the caller's own clock; only differences between them matter.
 */
export class Announcer {
  private feed: (FeedItem & { expiresAt: number })[] = [];
  private callouts: (Callout & { expiresAt: number })[] = [];
  private nextId = 0;
  private recentKills: number[] = [];
  killedBy: Named | null = null;

  constructor(private readonly localId: string | null) {}

  eliminated(killer: Named & { id: string }, victim: Named & { id: string }, streak: number, now: number): void {
    const mine = killer.id === this.localId;
    this.feed.push({
      id: ++this.nextId,
      killerName: killer.name,
      killerColor: killer.color,
      victimName: victim.name,
      victimColor: victim.color,
      involvesMe: mine || victim.id === this.localId,
      expiresAt: now + FEED_LIFETIME_MS,
    });
    this.feed = this.feed.slice(-FEED_LENGTH);

    if (victim.id === this.localId) {
      this.killedBy = { name: killer.name, color: killer.color };
      this.recentKills = [];
      return;
    }
    if (mine) {
      this.recentKills = [...this.recentKills.filter((at) => now - at < MULTI_KILL_WINDOW_MS), now];
      const multi = MULTI_KILLS[Math.min(this.recentKills.length, 4)];
      const spree = STREAKS[streak];
      if (spree) this.say(spree, `${streak} in a row`, 'volt', now);
      else if (multi) this.say(multi, undefined, 'volt', now);
      else this.say(`${victim.name} eliminated`, `+${GAME.SCORE_PER_ELIMINATION}`, 'ion', now);
      return;
    }
    // Someone else's big streak is everyone's business.
    if (streak >= 5 && STREAKS[streak]) this.say(`${killer.name}: ${STREAKS[streak]}`, undefined, 'plasma', now);
  }

  pickup(playerId: string, kind: PickupKind, now: number): void {
    if (playerId !== this.localId) return;
    const callout = PICKUP_CALLOUTS[kind];
    this.say(callout.text, callout.detail, 'ion', now);
  }

  respawned(playerId: string): void {
    if (playerId === this.localId) this.killedBy = null;
  }

  private say(text: string, detail: string | undefined, tone: CalloutTone, now: number): void {
    this.callouts.push({ id: ++this.nextId, text, detail, tone, expiresAt: now + CALLOUT_LIFETIME_MS });
    this.callouts = this.callouts.slice(-2);
  }

  /** The feed lines and callouts still on screen at `now`. */
  current(now: number): { feed: FeedItem[]; callouts: Callout[] } {
    this.feed = this.feed.filter((item) => item.expiresAt > now);
    this.callouts = this.callouts.filter((item) => item.expiresAt > now);
    return {
      feed: this.feed.map(({ expiresAt: _, ...item }) => item),
      callouts: this.callouts.map(({ expiresAt: _, ...item }) => item),
    };
  }
}

/** The local player's line of the HUD, from their state in the world. `time` is the world's clock. */
export function meHud(
  me: Pick<
    PlayerState,
    'id' | 'hp' | 'shield' | 'alive' | 'respawnAt' | 'rapidUntil' | 'spreadUntil' | 'shieldUntil' | 'streak' | 'eliminations' | 'deaths' | 'score'
  >,
  time: number,
  standings: Standing[],
  killedBy: Named | null,
): MeHud {
  return {
    hp: me.hp,
    shield: me.shield,
    alive: me.alive,
    respawnIn: me.alive ? 0 : Math.max(0, Math.ceil((me.respawnAt - time) / 1000)),
    rapidMs: Math.max(0, me.rapidUntil - time),
    spreadMs: Math.max(0, me.spreadUntil - time),
    shieldMs: me.shield > 0 ? Math.max(0, me.shieldUntil - time) : 0,
    streak: me.streak,
    eliminations: me.eliminations,
    deaths: me.deaths,
    score: me.score,
    placement: standings.find((s) => s.id === me.id)?.placement ?? 0,
    killedBy: me.alive ? null : killedBy,
  };
}
