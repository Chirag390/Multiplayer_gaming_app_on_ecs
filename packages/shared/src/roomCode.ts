import { GAME } from './constants';

/** No 0/O or 1/I, so a code can be read aloud without confusion. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${GAME.ROOM_CODE_LENGTH}}$`);

export function generateRoomCode(rand: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < GAME.ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[Math.floor(rand() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

/** Uppercases and strips spaces and dashes, so "abc-234" typed by a player still works. */
export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_PATTERN.test(code);
}
