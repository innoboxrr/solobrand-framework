/**
 * Buyers in the database: found or created by a verified e-mail, their sessions (only the
 * token's SHA-256 is stored), blocking. No HTTP here: provider.ts is the HTTP side.
 */
import { randomToken, revokeOAuthSubject, sha256Hex } from '@solobrand/auth';
import type { Database } from '@solobrand/db';

export interface BuyerRow {
  readonly id: number;
  readonly email: string;
  readonly name: string | null;
  readonly phone: string | null;
  readonly blocked_at: string | null;
  readonly created_at: string;
  readonly [k: string]: unknown;
}

/** What the API answers about a buyer (to the buyer, or to the app's panel). */
export interface Buyer {
  readonly id: number;
  readonly email: string;
  readonly name: string | null;
  readonly phone: string | null;
  readonly blocked: boolean;
  readonly created_at: string;
}

export function buyerView(row: BuyerRow): Buyer {
  return {
    id: Number(row.id),
    email: row.email,
    name: row.name,
    phone: row.phone,
    blocked: row.blocked_at !== null && row.blocked_at !== undefined,
    created_at: String(row.created_at),
  };
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

const SELECT = 'select id, email, name, phone, blocked_at, created_at from buyers';

export async function buyerById(db: Database, id: number): Promise<BuyerRow | null> {
  return db.first<BuyerRow>(`${SELECT} where id = ? limit 1`, [id]);
}

/** The buyer with this address, or null (addresses are kept normalized). */
export async function buyerByEmail(db: Database, email: string): Promise<BuyerRow | null> {
  return db.first<BuyerRow>(`${SELECT} where email = ? limit 1`, [normalizeEmail(email)]);
}

/**
 * The buyer with this (verified) address, created the first time. A name fills an empty one,
 * never overwrites what the buyer wrote. `created` says whether this call made the account.
 */
export async function findOrCreateBuyer(db: Database, email: string, name: string | null, at: string): Promise<{ row: BuyerRow; created: boolean }> {
  const address = normalizeEmail(email);
  const inserted = await db.execute('insert into buyers (email, name, created_at, updated_at) values (?, ?, ?, ?) on conflict (email) do nothing', [address, name, at, at]);
  const created = inserted.changes > 0;
  if (!created && name !== null && name.trim() !== '') {
    await db.execute("update buyers set name = ?, updated_at = ? where email = ? and (name is null or name = '')", [name.trim(), at, address]);
  }
  const row = await db.first<BuyerRow>(`${SELECT} where email = ? limit 1`, [address]);
  if (row === null) throw new Error('buyers: the row just written is missing');
  return { row, created };
}

/** A new session for the buyer: answers the raw token (the cookie's value); only its hash is kept. */
export async function startBuyerSession(db: Database, buyerId: number, now: Date, days: number): Promise<string> {
  const token = randomToken();
  const at = now.toISOString();
  const expires = new Date(now.getTime() + days * 86_400_000).toISOString();
  await db.execute('insert into buyer_sessions (buyer_id, token_hash, expires_at, created_at, updated_at) values (?, ?, ?, ?, ?)', [buyerId, await sha256Hex(token), expires, at, at]);
  return token;
}

/** The buyer behind a session token, if the session is alive and the buyer not blocked. */
export async function buyerBySession(db: Database, token: string | null, now: Date): Promise<BuyerRow | null> {
  if (token === null || token === '' || token.length > 200) return null;
  return db.first<BuyerRow>(
    'select b.id, b.email, b.name, b.phone, b.blocked_at, b.created_at from buyer_sessions s join buyers b on b.id = s.buyer_id where s.token_hash = ? and s.expires_at > ? and b.blocked_at is null limit 1',
    [await sha256Hex(token), now.toISOString()],
  );
}

export async function endBuyerSession(db: Database, token: string): Promise<void> {
  await db.execute('delete from buyer_sessions where token_hash = ?', [await sha256Hex(token)]);
}

/** Blocks the buyer (every session and every connected assistant ends at once) or lets them back. Answers false when there is no such buyer. */
export async function setBuyerBlocked(db: Database, buyerId: number, blocked: boolean, at: string): Promise<boolean> {
  const res = await db.execute('update buyers set blocked_at = ?, updated_at = ? where id = ?', [blocked ? at : null, at, buyerId]);
  if (res.changes === 0) return false;
  if (blocked) {
    await db.execute('delete from buyer_sessions where buyer_id = ?', [buyerId]);
    await revokeOAuthSubject(db, 'buyer', buyerId, new Date(at));
  }
  return true;
}

/** Sessions that ran out (a scheduled task may call it; a dead session is never accepted anyway). */
export async function pruneBuyerSessions(db: Database, now: Date): Promise<number> {
  return (await db.execute('delete from buyer_sessions where expires_at <= ?', [now.toISOString()])).changes;
}
