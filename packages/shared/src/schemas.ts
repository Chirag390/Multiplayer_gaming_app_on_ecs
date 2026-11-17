import { z } from 'zod';
import { GAME } from './constants';
import { isValidRoomCode, normalizeRoomCode } from './roomCode';

/**
 * Request validation. The web app uses these for form errors; the API (Phase 3)
 * uses the same objects to validate request bodies, so the two can never disagree.
 */

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Use at least 3 characters')
  .max(20, 'Use 20 characters or fewer')
  .regex(/^[A-Za-z0-9_]+$/, 'Letters, numbers and underscores only');

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use 128 characters or fewer');

export const registerSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your email or username'),
  password: z.string().min(1, 'Enter your password'),
});

export const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(24, 'Use 24 characters or fewer')
    .optional(),
  avatarColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour')
    .optional(),
});

export const gameTypeSchema = z.enum(['battle']);

export const createRoomSchema = z.object({
  game: gameTypeSchema.default('battle'),
  maxPlayers: z.number().int().min(GAME.ROOM_MIN_PLAYERS).max(GAME.ROOM_MAX_PLAYERS).default(GAME.ROOM_MAX_PLAYERS),
});

export const roomCodeSchema = z
  .string()
  .transform(normalizeRoomCode)
  .refine(isValidRoomCode, `Room codes are ${GAME.ROOM_CODE_LENGTH} letters and numbers`);

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** Flattens a zod error into { field: message } for forms. First message per field wins. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_';
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}
