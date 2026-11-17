import { describe, expect, it } from 'vitest';
import { generateRoomCode, isValidRoomCode, normalizeRoomCode, ROOM_CODE_ALPHABET } from './roomCode';
import { fieldErrors, loginSchema, registerSchema, roomCodeSchema } from './schemas';

describe('registerSchema', () => {
  it('accepts a valid registration and normalises the email', () => {
    const result = registerSchema.safeParse({
      username: 'vex_01',
      email: '  Vex@Example.com ',
      password: 'correct-horse-battery',
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.email).toBe('vex@example.com');
  });

  it('returns one message per invalid field', () => {
    const result = registerSchema.safeParse({ username: 'a!', email: 'nope', password: 'short' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = fieldErrors(result.error);
      expect(Object.keys(errors).sort()).toEqual(['email', 'password', 'username']);
      expect(errors.password).toMatch(/10 characters/);
    }
  });
});

describe('loginSchema', () => {
  it('requires both fields', () => {
    expect(loginSchema.safeParse({ identifier: '', password: '' }).success).toBe(false);
    expect(loginSchema.safeParse({ identifier: 'vex', password: 'x' }).success).toBe(true);
  });
});

describe('room codes', () => {
  it('generates codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateRoomCode();
      expect(isValidRoomCode(code)).toBe(true);
      expect(code).not.toMatch(/[01OI]/);
    }
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
  });

  it('normalises what a player types', () => {
    expect(normalizeRoomCode(' abc-234 ')).toBe('ABC234');
    expect(roomCodeSchema.safeParse('abc 234').success).toBe(true);
    expect(roomCodeSchema.safeParse('ABC10O').success).toBe(false);
    expect(roomCodeSchema.safeParse('ABC').success).toBe(false);
  });
});
