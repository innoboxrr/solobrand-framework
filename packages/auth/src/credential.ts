/**
 * The credential a login VERIFIED (AUD-23).
 *
 * `users.auth_version` goes up by one, in the same batch as the new hash, on
 * every password reset and change. A login remembers the version (and the hash)
 * it checked on the very `User` object it returns; the session manager stores
 * that version on the session row and `resolve()` refuses a session whose
 * version is not the account's current one. So a login that verified the OLD
 * password and is still in flight when a reset lands produces a dead session,
 * whatever order the statements reach the database in. The known-device row is
 * bound to the verified hash for the same reason, never to a re-read.
 *
 * Kept off the object's own properties on purpose: the `User` goes out as JSON.
 */
import type { User } from './contracts.js';

export interface VerifiedCredential {
  /** The password hash that was checked (after a re-hash, the new one of the same password). */
  readonly hash: string;
  /** `users.auth_version` when it was checked. */
  readonly version: number;
}

const verified = new WeakMap<object, VerifiedCredential>();

/** Tags `user` with the credential that was just verified for it. Returns `user`. */
export function rememberCredential<U extends User>(user: U, credential: VerifiedCredential): U {
  verified.set(user, credential);
  return user;
}

/** The credential verified for this `User` object, or null when none was (e.g. a re-read row). */
export function verifiedCredential(user: User): VerifiedCredential | null {
  return verified.get(user) ?? null;
}
