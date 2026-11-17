import { GAME, PLAYER_COLORS } from '@neon-arena/shared';
import type { BotSkill } from './bots';

/** A practice match set up on the practice page and played on its own full-screen route. */
export interface PracticeSettings {
  bots: number;
  skill: BotSkill;
  seconds: number;
}

export const PRACTICE_DEFAULTS: PracticeSettings = { bots: 5, skill: 'normal', seconds: GAME.MATCH_DURATION_SECONDS };
export const PRACTICE_LENGTHS = [90, 180, 300] as const;
export const SKILLS: { id: BotSkill; name: string; detail: string }[] = [
  { id: 'easy', name: 'Recruit', detail: 'Slow to react, wide of the mark' },
  { id: 'normal', name: 'Veteran', detail: 'A fair fight' },
  { id: 'hard', name: 'Elite', detail: 'Quick, accurate, leads its shots' },
];

/** Settings travel in the address, so a reload or a shared link plays the same match again. */
export function readPracticeSettings(params: URLSearchParams): PracticeSettings {
  const bots = Number(params.get('bots'));
  const seconds = Number(params.get('seconds'));
  const skill = params.get('skill');
  return {
    bots: Number.isInteger(bots) && bots >= 1 && bots <= GAME.ROOM_MAX_PLAYERS - 1 ? bots : PRACTICE_DEFAULTS.bots,
    skill: skill === 'easy' || skill === 'normal' || skill === 'hard' ? skill : PRACTICE_DEFAULTS.skill,
    seconds: (PRACTICE_LENGTHS as readonly number[]).includes(seconds) ? seconds : PRACTICE_DEFAULTS.seconds,
  };
}

export function practiceQuery(settings: PracticeSettings): string {
  return new URLSearchParams({ bots: String(settings.bots), skill: settings.skill, seconds: String(settings.seconds) }).toString();
}

/** A visitor who has not signed in plays as a guest, in the first colour. */
export const GUEST = { id: 'guest', name: 'You', color: PLAYER_COLORS[0] };
