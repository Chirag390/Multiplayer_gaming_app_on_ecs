import argon2 from 'argon2';

/**
 * Password hashing with argon2id.
 *
 * A password hash must be slow and memory-hungry on purpose: if the users table
 * ever leaks, every guess costs an attacker real time and RAM. A plain SHA-256
 * can be tried billions of times a second on a GPU; these settings allow a few
 * per second per core. The salt is random per password and stored inside the
 * hash string, so two users with the same password get different hashes.
 */
const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024, // KiB. OWASP's baseline for argon2id.
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    // A malformed hash is a failed login, not a crash.
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/**
 * Called when a login names an account that does not exist. It spends the same
 * time a real verification would, so response time does not reveal which
 * usernames are registered.
 */
export async function burnVerificationTime(password: string): Promise<void> {
  dummyHash ??= hashPassword('not-a-real-password');
  await verifyPassword(await dummyHash, password);
}
