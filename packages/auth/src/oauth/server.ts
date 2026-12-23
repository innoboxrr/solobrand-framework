/**
 * The app's OAuth 2.1 authorization server, without HTTP (P26-22-F2): registration of public
 * clients (RFC 7591), authorization codes bound to a PKCE S256 challenge, short access tokens,
 * rotating refresh tokens, revocation (RFC 7009) and the check of a presented access token. The
 * pages, the metadata and who may consent live with what it protects (`@solobrand/mcp/runtime`).
 *
 * What holds, whatever the caller does:
 * - A code is single use, lives 60 seconds and is spent by ANY attempt; presenting a spent one ends
 *   the connection it opened (RFC 6749 §4.1.2).
 * - A refresh token is spent by its use; presenting a spent one ends the whole connection (someone
 *   holds a copy). Both claims are one conditional UPDATE: of two simultaneous uses, one wins.
 * - Tokens are bound to a resource (RFC 8707) and to it alone: the API's `token` guard does not know
 *   them, so a connection never opens `/api/*`.
 * - A grant remembers the person's credential version (AUD-23): a password reset or change ends it.
 * - Revocation is immediate: every check reads the grant.
 */
import type { Clock } from '@solobrand/core';
import type { Database } from '@solobrand/db';
import { base64UrlEncode, randomToken, sha256Hex, timingSafeEqual } from '../crypto/index.js';
import { parseToken } from '../tokens/format.js';
import { checkRedirectHosts, DEFAULT_REDIRECT_HOSTS, LEFT_OUT_REDIRECTS, parseRedirectUri, redirectMatches, type RedirectHost } from './redirects.js';
import { ensureOAuthTables, OAUTH_CLIENTS_TABLE, OAUTH_CODES_TABLE, OAUTH_GRANTS_TABLE, OAUTH_TOKENS_TABLE } from './schema.js';

export const OAUTH_ACCESS_PREFIX = 'sboa_';
export const OAUTH_REFRESH_PREFIX = 'sbor_';
export const OAUTH_CODE_SECONDS = 60;
export const OAUTH_ACCESS_SECONDS = 3600;
export const OAUTH_REFRESH_DAYS = 30;
/** However much it is refreshed, a connection asks the person again after this. */
export const OAUTH_GRANT_DAYS = 90;
export const MAX_REDIRECT_URIS = 5;

export type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'invalid_scope'
  | 'invalid_target'
  | 'unsupported_grant_type'
  | 'invalid_client_metadata'
  | 'invalid_redirect_uri';

export type OAuthResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: OAuthErrorCode; readonly description: string };

/** Who said yes. `version`: `users.auth_version` for a user; 0 where there is none. */
export interface OAuthSubject {
  readonly kind: 'user' | 'buyer';
  readonly id: number;
}

/** The person as they are now, or null when they are gone or may no longer sign in. */
export interface OAuthPerson {
  readonly id: number;
  readonly email: string;
  readonly emailVerifiedAt: string | null;
  readonly version: number;
}

export interface OAuthClient {
  readonly id: string;
  /** What the client CALLS ITSELF: never verified, always shown as such. */
  readonly name: string;
  readonly redirectUris: readonly string[];
  readonly createdAt: Date;
}

export interface OAuthTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
  readonly scopes: readonly string[];
}

export interface OAuthAccess {
  readonly grantId: number;
  readonly clientId: string;
  readonly subject: OAuthSubject;
  readonly person: OAuthPerson;
  readonly scopes: readonly string[];
}

/** `stale`: it was a real token of ours, now expired or revoked (not a guess). */
export type OAuthCheck = { readonly ok: true; readonly access: OAuthAccess } | { readonly ok: false; readonly stale: boolean };

export interface OAuthConnection {
  readonly id: number;
  readonly client: string;
  readonly scopes: readonly string[];
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly expiresAt: Date;
}

export interface OAuthServerOptions {
  readonly db: Database;
  readonly clock: Clock;
  /** The scopes the app declares NOW: one it no longer declares stops working at once. */
  readonly scopes: readonly string[];
  /** Exact https hosts a code may be sent to, besides loopback (default: Claude's). */
  readonly redirectHosts?: readonly RedirectHost[];
  /** The buyer as they are now, or null when gone or blocked. Without it, no buyer has a connection. */
  readonly findBuyer?: (id: number) => Promise<{ readonly id: number; readonly email: string } | null>;
}

const CLIENT_ID = /^mcp_[A-Za-z0-9_-]{43}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const DUMMY_HASH = '0'.repeat(64);
const DAY_MS = 86_400_000;
const TOUCH_MS = 60_000;
/** Control, zero-width and bidirectional characters: a name must not disguise itself on the consent page. */
const DISGUISE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]/gu;

const fail = (error: OAuthErrorCode, description: string): { readonly ok: false; readonly error: OAuthErrorCode; readonly description: string } => ({ ok: false, error, description });
const isObject = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isPkceChallenge(value: string): boolean {
  return CHALLENGE.test(value);
}

/** `BASE64URL(SHA256(verifier))`. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64UrlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

export function cleanClientName(value: unknown): string {
  const name = typeof value === 'string' ? value.slice(0, 1000).normalize('NFKC').replace(DISGUISE, '').replace(/\s+/g, ' ').trim() : '';
  return [...name].slice(0, 80).join('');
}

function storedList(raw: unknown): string[] {
  try {
    const v: unknown = JSON.parse(String(raw));
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

interface GrantRow {
  readonly [key: string]: unknown;
  readonly id: number;
  readonly client_id: string;
  readonly subject_kind: string;
  readonly subject_id: number;
  readonly auth_version: number;
  readonly scopes: string;
  readonly resource: string;
  readonly expires_at: number;
  readonly last_used_at: number | null;
  readonly revoked_at: number | null;
}

interface TokenRow {
  readonly [key: string]: unknown;
  readonly id: number;
  readonly grant_id: number;
  readonly kind: string;
  readonly token_hash: string;
  readonly scopes: string;
  readonly expires_at: number;
  readonly used_at: number | null;
}

export class OAuthServer {
  private readonly db: Database;
  private readonly clock: Clock;
  private readonly declared: ReadonlySet<string>;
  readonly redirectHosts: readonly RedirectHost[];
  private readonly findBuyer: OAuthServerOptions['findBuyer'];

  constructor(options: OAuthServerOptions) {
    this.db = options.db;
    this.clock = options.clock;
    this.declared = new Set(options.scopes);
    this.redirectHosts = checkRedirectHosts(options.redirectHosts ?? DEFAULT_REDIRECT_HOSTS);
    this.findBuyer = options.findBuyer;
  }

  private now(): number {
    return this.clock.now().getTime();
  }

  // ── clients ────────────────────────────────────────────────────────────

  /**
   * RFC 7591: a PUBLIC client (no secret, whatever it asked for). Every redirect URI must be one the
   * app may send a code to; one bad URI refuses the whole registration, except the exact ones of
   * `LEFT_OUT_REDIRECTS`, which are not registered.
   */
  async register(metadata: unknown): Promise<OAuthResult<OAuthClient>> {
    if (!isObject(metadata)) return fail('invalid_client_metadata', 'The body must be a JSON object.');
    const asked: unknown = metadata['redirect_uris'];
    if (!Array.isArray(asked) || asked.length === 0 || asked.length > MAX_REDIRECT_URIS) return fail('invalid_redirect_uri', `redirect_uris must list 1 to ${MAX_REDIRECT_URIS} URIs.`);
    const trusted = (uri: unknown): boolean => parseRedirectUri(uri, this.redirectHosts) !== null;
    const uris = asked.filter((uri: unknown) => trusted(uri) || !LEFT_OUT_REDIRECTS.includes(uri as string));
    if (uris.length === 0 || !uris.every(trusted)) return fail('invalid_redirect_uri', 'A redirect URI must be http on localhost, 127.0.0.1 or [::1], or https on a host this app trusts.');
    const grants = metadata['grant_types'];
    if (grants !== undefined && (!Array.isArray(grants) || !grants.includes('authorization_code'))) return fail('invalid_client_metadata', 'grant_types must include authorization_code.');
    const responses = metadata['response_types'];
    if (responses !== undefined && (!Array.isArray(responses) || !responses.includes('code'))) return fail('invalid_client_metadata', 'response_types must include code.');

    await ensureOAuthTables(this.db);
    const client: OAuthClient = { id: `mcp_${randomToken(32)}`, name: cleanClientName(metadata['client_name']), redirectUris: [...new Set(uris as string[])], createdAt: new Date(this.now()) };
    await this.db.execute(`INSERT INTO ${OAUTH_CLIENTS_TABLE} (id, name, redirect_uris, created_at, used_at) VALUES (?, ?, ?, ?, NULL)`, [client.id, client.name, JSON.stringify(client.redirectUris), client.createdAt.getTime()]);
    return { ok: true, value: client };
  }

  async client(id: unknown): Promise<OAuthClient | null> {
    if (typeof id !== 'string' || !CLIENT_ID.test(id)) return null;
    await ensureOAuthTables(this.db);
    const row = await this.db.first<{ id: string; name: string; redirect_uris: string; created_at: number }>(`SELECT id, name, redirect_uris, created_at FROM ${OAUTH_CLIENTS_TABLE} WHERE id = ?`, [id]);
    return row === null ? null : { id: String(row.id), name: String(row.name), redirectUris: storedList(row.redirect_uris), createdAt: new Date(Number(row.created_at)) };
  }

  /** Whether a code for this client may be sent to `uri` (registered, and still trusted by the app). */
  mayRedirect(client: OAuthClient, uri: string): boolean {
    return redirectMatches(uri, client.redirectUris, this.redirectHosts);
  }

  // ── consent → code ─────────────────────────────────────────────────────

  /** The person said yes: opens the connection and returns its one-use code. The caller authenticated them. */
  async authorize(input: { readonly client: OAuthClient; readonly redirectUri: string; readonly challenge: string; readonly resource: string; readonly scopes: readonly string[]; readonly subject: OAuthSubject }): Promise<string> {
    const scopes = [...new Set(input.scopes)];
    if (scopes.length === 0 || scopes.some((s) => !this.declared.has(s))) throw new Error('@solobrand/auth: a connection needs scopes the app declares');
    if (!isPkceChallenge(input.challenge) || !this.mayRedirect(input.client, input.redirectUri)) throw new Error('@solobrand/auth: the authorization request was not validated');
    const person = await this.findPerson(input.subject);
    if (person === null) throw new Error('@solobrand/auth: nobody to authorize');
    await ensureOAuthTables(this.db);
    const now = this.now();
    const grant = await this.db.execute(
      `INSERT INTO ${OAUTH_GRANTS_TABLE} (client_id, subject_kind, subject_id, auth_version, scopes, resource, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.client.id, input.subject.kind, input.subject.id, person.version, JSON.stringify(scopes), input.resource, now, now + OAUTH_GRANT_DAYS * DAY_MS],
    );
    if (grant.lastRowId === null) throw new Error('@solobrand/auth: the grant was not stored');
    await this.db.execute(`UPDATE ${OAUTH_CLIENTS_TABLE} SET used_at = ? WHERE id = ?`, [now, input.client.id]);
    const code = randomToken(32);
    await this.db.execute(`INSERT INTO ${OAUTH_CODES_TABLE} (code_hash, grant_id, redirect_uri, code_challenge, expires_at, used_at) VALUES (?, ?, ?, ?, ?, NULL)`, [
      await sha256Hex(code),
      grant.lastRowId,
      input.redirectUri,
      input.challenge,
      now + OAUTH_CODE_SECONDS * 1000,
    ]);
    return code;
  }

  // ── code / refresh → tokens ────────────────────────────────────────────

  async exchange(input: { readonly code: unknown; readonly clientId: unknown; readonly verifier: unknown; readonly redirectUri?: unknown; readonly resource?: unknown }): Promise<OAuthResult<OAuthTokens>> {
    const client = await this.client(input.clientId);
    if (client === null) return fail('invalid_client', 'Unknown client: register again.');
    if (typeof input.code !== 'string' || input.code === '') return fail('invalid_request', 'code is required.');
    if (typeof input.verifier !== 'string' || !VERIFIER.test(input.verifier)) return fail('invalid_request', 'code_verifier is required (43 to 128 characters).');
    const bad = fail('invalid_grant', 'The code is not valid: it may have expired or been used.');

    const hash = await sha256Hex(input.code);
    const row = await this.db.first<{ grant_id: number; redirect_uri: string; code_challenge: string; expires_at: number }>(`SELECT grant_id, redirect_uri, code_challenge, expires_at FROM ${OAUTH_CODES_TABLE} WHERE code_hash = ?`, [hash]);
    if (row === null) return bad;
    // The claim is the UPDATE: spent whatever follows (a mismatch is someone trying it on).
    const now = this.now();
    if ((await this.db.execute(`UPDATE ${OAUTH_CODES_TABLE} SET used_at = ? WHERE code_hash = ? AND used_at IS NULL`, [now, hash])).changes !== 1) {
      await this.revokeGrant(Number(row.grant_id));
      return bad;
    }
    const grant = (await this.liveGrant(Number(row.grant_id)))?.grant ?? null;
    const proven = timingSafeEqual(await pkceChallenge(input.verifier), String(row.code_challenge));
    if (grant === null || !proven || Number(row.expires_at) <= now || grant.client_id !== client.id || (input.redirectUri !== undefined && input.redirectUri !== row.redirect_uri)) {
      await this.revokeGrant(Number(row.grant_id));
      return bad;
    }
    if (input.resource !== undefined && input.resource !== grant.resource) {
      await this.revokeGrant(Number(row.grant_id));
      return fail('invalid_target', 'The code was issued for another resource.');
    }
    return this.issue(grant, this.scopesOf(grant.scopes));
  }

  async refresh(input: { readonly refreshToken: unknown; readonly clientId: unknown; readonly scope?: unknown; readonly resource?: unknown }): Promise<OAuthResult<OAuthTokens>> {
    const client = await this.client(input.clientId);
    if (client === null) return fail('invalid_client', 'Unknown client: register again.');
    if (typeof input.refreshToken !== 'string' || input.refreshToken === '') return fail('invalid_request', 'refresh_token is required.');
    const bad = fail('invalid_grant', 'The refresh token is not valid: connect again.');

    const row = await this.token(input.refreshToken, 'refresh');
    if (row === null) return bad;
    const grant = (await this.liveGrant(Number(row.grant_id)))?.grant ?? null;
    if (grant === null || grant.client_id !== client.id) return bad;
    const now = this.now();
    if (Number(row.expires_at) <= now) return bad;
    // Checked before spending it: a wrong parameter is a mistake of the client that holds it, not a theft.
    if (input.resource !== undefined && input.resource !== grant.resource) return fail('invalid_target', 'The connection is for another resource.');
    const granted = this.scopesOf(grant.scopes);
    const asked = typeof input.scope === 'string' && input.scope.trim() !== '' ? [...new Set(input.scope.trim().split(/ +/))] : granted;
    if (asked.length === 0 || asked.some((s) => !granted.includes(s))) return fail('invalid_scope', 'Only what the person already granted can be asked for.');
    if ((await this.db.execute(`UPDATE ${OAUTH_TOKENS_TABLE} SET used_at = ? WHERE id = ? AND used_at IS NULL`, [now, Number(row.id)])).changes !== 1) {
      // Two hold the same refresh token: nobody can tell which is the thief. The connection ends.
      await this.revokeGrant(Number(row.grant_id));
      return bad;
    }
    return this.issue(grant, asked);
  }

  private async issue(grant: GrantRow, scopes: readonly string[]): Promise<OAuthResult<OAuthTokens>> {
    if (scopes.length === 0) return fail('invalid_grant', 'The app no longer offers what was granted: connect again.');
    const now = this.now();
    const end = Number(grant.expires_at);
    const accessEnds = Math.min(now + OAUTH_ACCESS_SECONDS * 1000, end);
    const mint = async (kind: 'access' | 'refresh', prefix: string, expiresAt: number): Promise<string> => {
      const secret = randomToken(32);
      const { lastRowId } = await this.db.execute(`INSERT INTO ${OAUTH_TOKENS_TABLE} (grant_id, kind, token_hash, scopes, expires_at, used_at) VALUES (?, ?, ?, ?, ?, NULL)`, [Number(grant.id), kind, await sha256Hex(secret), JSON.stringify(scopes), expiresAt]);
      if (lastRowId === null) throw new Error('@solobrand/auth: the token was not stored');
      return `${prefix}${lastRowId}_${secret}`;
    };
    const accessToken = await mint('access', OAUTH_ACCESS_PREFIX, accessEnds);
    const refreshToken = await mint('refresh', OAUTH_REFRESH_PREFIX, Math.min(now + OAUTH_REFRESH_DAYS * DAY_MS, end));
    return { ok: true, value: { accessToken, refreshToken, expiresIn: Math.max(1, Math.floor((accessEnds - now) / 1000)), scopes } };
  }

  // ── a presented access token ───────────────────────────────────────────

  /** The connection behind an access token presented at `resource`. Never throws for a bad one. */
  async authenticate(presented: string, resource: string): Promise<OAuthCheck> {
    const row = await this.token(presented, 'access');
    if (row === null) return { ok: false, stale: false };
    const now = this.now();
    const live = await this.liveGrant(Number(row.grant_id));
    if (live === null || Number(row.expires_at) <= now || live.grant.resource !== resource) return { ok: false, stale: true };
    const { grant, subject, person } = live;
    const granted = this.scopesOf(grant.scopes);
    const scopes = this.scopesOf(row.scopes).filter((s) => granted.includes(s));
    if (grant.last_used_at === null || now - Number(grant.last_used_at) >= TOUCH_MS) await this.db.execute(`UPDATE ${OAUTH_GRANTS_TABLE} SET last_used_at = ? WHERE id = ?`, [now, Number(grant.id)]);
    return { ok: true, access: { grantId: Number(grant.id), clientId: grant.client_id, subject, person, scopes } };
  }

  // ── revocation ─────────────────────────────────────────────────────────

  /** RFC 7009: either token ends the whole connection; an unknown one changes nothing (and says nothing). */
  async revoke(input: { readonly token: unknown; readonly clientId: unknown }): Promise<OAuthResult<void>> {
    const client = await this.client(input.clientId);
    if (client === null) return fail('invalid_client', 'Unknown client.');
    if (typeof input.token !== 'string' || input.token === '') return fail('invalid_request', 'token is required.');
    const row = (await this.token(input.token, 'access')) ?? (await this.token(input.token, 'refresh'));
    if (row !== null) await this.db.execute(`UPDATE ${OAUTH_GRANTS_TABLE} SET revoked_at = ? WHERE id = ? AND client_id = ? AND revoked_at IS NULL`, [this.now(), Number(row.grant_id), client.id]);
    return { ok: true, value: undefined };
  }

  /** The person's live connections, newest first. */
  async connections(subject: OAuthSubject): Promise<readonly OAuthConnection[]> {
    await ensureOAuthTables(this.db);
    // A yes whose code was never exchanged is not a connection yet.
    const rows = await this.db.select<GrantRow & { client_name: string | null; created_at: number }>(
      `SELECT g.*, c.name AS client_name FROM ${OAUTH_GRANTS_TABLE} g LEFT JOIN ${OAUTH_CLIENTS_TABLE} c ON c.id = g.client_id
       WHERE g.subject_kind = ? AND g.subject_id = ? AND g.revoked_at IS NULL AND g.expires_at > ? AND EXISTS (SELECT 1 FROM ${OAUTH_TOKENS_TABLE} t WHERE t.grant_id = g.id AND t.used_at IS NULL AND t.expires_at > ?)
       ORDER BY g.id DESC LIMIT 100`,
      [subject.kind, subject.id, this.now(), this.now()],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      client: r.client_name === null ? '' : String(r.client_name),
      scopes: this.scopesOf(r.scopes),
      createdAt: new Date(Number(r.created_at)),
      lastUsedAt: r.last_used_at === null ? null : new Date(Number(r.last_used_at)),
      expiresAt: new Date(Number(r.expires_at)),
    }));
  }

  /** Ends one connection of THIS person; false when it is not theirs. */
  async disconnect(subject: OAuthSubject, grantId: number): Promise<boolean> {
    await ensureOAuthTables(this.db);
    return (await this.db.execute(`UPDATE ${OAUTH_GRANTS_TABLE} SET revoked_at = ? WHERE id = ? AND subject_kind = ? AND subject_id = ? AND revoked_at IS NULL`, [this.now(), grantId, subject.kind, subject.id])).changes === 1;
  }

  /** The person as they are now. A buyer has no password: blocking is what ends their connections. */
  private async findPerson(subject: OAuthSubject): Promise<OAuthPerson | null> {
    if (subject.kind === 'buyer') {
      const buyer = (await this.findBuyer?.(subject.id)) ?? null;
      return buyer === null || buyer.id !== subject.id ? null : { id: buyer.id, email: buyer.email, emailVerifiedAt: null, version: 0 };
    }
    const row = await this.db.first<{ id: number; email: string; email_verified_at: string | null; auth_version: number | null }>('SELECT id, email, email_verified_at, auth_version FROM users WHERE id = ?', [subject.id]);
    return row === null ? null : { id: Number(row.id), email: String(row.email), emailVerifiedAt: row.email_verified_at ?? null, version: Number(row.auth_version ?? 0) };
  }

  // ── inside ─────────────────────────────────────────────────────────────

  private async revokeGrant(id: number): Promise<void> {
    await this.db.execute(`UPDATE ${OAUTH_GRANTS_TABLE} SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`, [this.now(), id]);
  }

  /** The grant when it still stands: not revoked, not past its end, and the person still has the credential that said yes. */
  private async liveGrant(id: number): Promise<{ readonly grant: GrantRow; readonly subject: OAuthSubject; readonly person: OAuthPerson } | null> {
    const grant = await this.db.first<GrantRow>(`SELECT id, client_id, subject_kind, subject_id, auth_version, scopes, resource, expires_at, last_used_at, revoked_at FROM ${OAUTH_GRANTS_TABLE} WHERE id = ?`, [id]);
    if (grant === null || grant.revoked_at !== null || Number(grant.expires_at) <= this.now()) return null;
    const subject = subjectOf(grant);
    const person = subject === null ? null : await this.findPerson(subject);
    return subject === null || person === null || person.version !== Number(grant.auth_version) ? null : { grant, subject, person };
  }

  /** The row of a token whose secret matches, spent or not; null otherwise. The same work either way. */
  private async token(presented: string, kind: 'access' | 'refresh'): Promise<TokenRow | null> {
    await ensureOAuthTables(this.db);
    const parsed = parseToken(presented, kind === 'access' ? OAUTH_ACCESS_PREFIX : OAUTH_REFRESH_PREFIX);
    const hash = await sha256Hex(parsed?.secret ?? presented.slice(0, 256));
    const row = parsed === null ? null : await this.db.first<TokenRow>(`SELECT id, grant_id, kind, token_hash, scopes, expires_at, used_at FROM ${OAUTH_TOKENS_TABLE} WHERE id = ? AND kind = ?`, [parsed.id, kind]);
    return timingSafeEqual(hash, row === null ? DUMMY_HASH : String(row.token_hash)) ? row : null;
  }

  /** Stored scopes that the app still declares. */
  private scopesOf(raw: unknown): string[] {
    return storedList(raw).filter((s) => this.declared.has(s));
  }
}

function subjectOf(grant: GrantRow): OAuthSubject | null {
  const kind = grant.subject_kind;
  return kind === 'user' || kind === 'buyer' ? { kind, id: Number(grant.subject_id) } : null;
}
