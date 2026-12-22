/**
 * An action whose body is a file, and the cookies an action may set (P26-22-P6, SB·6).
 *
 * File: only on the app's screens (`surfaces: ["ui"]`). The screen adapter reads the body with its
 * cap enforced WHILE reading (Content-Length past it is refused unread), checks the type by its bytes
 * against `binary.types` (never what the client says), and hands the code an `ActionFile`. What is
 * kept of it (audit, idempotency, previews) is only its type, size and sha256, never its bytes.
 *
 * Cookies: an action declares the names it may set (`cookies`); `call.cookie(...)` queues one and only
 * the screen adapter writes it (`HttpOnly; Secure; SameSite=Lax; Path=/`). Every other surface ignores
 * it, so an action never depends on one. A framework cookie (FRAMEWORK_COOKIES of @solobrand/auth) or a
 * `__Host-`/`__Secure-` name is never declarable: opening or closing a session is not an action.
 */
import { FRAMEWORK_COOKIES } from '@solobrand/auth';
import { sniff } from '@solobrand/storage';

/** The types a binary action may accept: exactly those @solobrand/storage proves by their bytes. Never markup (SVG, HTML, XML) nor anything executable. */
export const BINARY_TYPES: readonly string[] = Object.freeze(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'video/mp4', 'video/webm']);

/** A binary action's cap: a route's body tops out at 16 MiB (@solobrand/http MAX_ROUTE_BODY). */
export const MAX_BINARY_BYTES = 16 * 1024 * 1024;

/** How much of the head is read to tell the type. */
const SNIFF_HEAD = 512;

/** The file a binary action receives. JSON (audit, idempotency, previews) only ever sees its summary. */
export class ActionFile {
  readonly bytes: Uint8Array;
  /**
   * The type its bytes prove, or null when they prove none we accept. The runner refuses a file whose
   * type is not one of the declaration's `binary.types` before the code runs: in the code it is always
   * one of them. Serve the file with this type, never with what the client sent.
   */
  readonly type: string | null;
  readonly sha256: string;

  constructor(bytes: Uint8Array, type: string | null, sha256: string) {
    this.bytes = bytes;
    this.type = type;
    this.sha256 = sha256;
    Object.freeze(this);
  }

  get size(): number {
    return this.bytes.byteLength;
  }

  /** The bytes as an ArrayBuffer of exactly the file (what `storage.put` takes). */
  arrayBuffer(): ArrayBuffer {
    const { buffer, byteOffset, byteLength } = this.bytes;
    if (buffer instanceof ArrayBuffer && byteOffset === 0 && byteLength === buffer.byteLength) return buffer;
    return this.bytes.slice().buffer as ArrayBuffer;
  }

  /** What is kept of it: never the bytes. */
  summary(): { readonly type: string | null; readonly size: number; readonly sha256: string } {
    return { type: this.type, size: this.size, sha256: this.sha256 };
  }

  toJSON(): { readonly type: string | null; readonly size: number; readonly sha256: string } {
    return this.summary();
  }
}

/** The type the bytes prove, if it is one a binary action may take; null otherwise (markup, unknown). */
export function detectBinaryType(bytes: Uint8Array): string | null {
  const type = sniff(bytes.subarray(0, SNIFF_HEAD));
  return type !== null && BINARY_TYPES.includes(type) ? type : null;
}

/** Reads a binary action's file into an ActionFile: the type proven by its bytes (or null). */
export async function actionFileOf(bytes: Uint8Array): Promise<ActionFile> {
  return new ActionFile(bytes, detectBinaryType(bytes), await sha256OfBytes(bytes));
}

export async function sha256OfBytes(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let hex = '';
  for (const b of digest) hex += b.toString(16).padStart(2, '0');
  return hex;
}

// ── cookies ───────────────────────────────────────────────────────────

/** RFC 6265 `token` (a cookie name), at most 64 characters. */
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;
/** RFC 6265 `cookie-octet`: no space, `"`, `,`, `;`, `\` nor control characters. */
const COOKIE_VALUE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*$/;
export const MAX_COOKIE_VALUE = 256;
/** The longest a declared cookie may live: 30 days. */
export const MAX_COOKIE_SECONDS = 30 * 24 * 60 * 60;
/** At most this many cookies per action. */
export const MAX_ACTION_COOKIES = 4;

const PREFIXED = /^__(host|secure)-/i;
const bare = (name: string): string => name.replace(PREFIXED, '').toLowerCase();
const RESERVED = new Set(FRAMEWORK_COOKIES.map(bare));

/** Why a name cannot be declared, or null when it can: a message key of messages.ts. */
export function cookieNameProblem(name: unknown): string | null {
  if (typeof name !== 'string' || !COOKIE_NAME.test(name)) return 'actions.spec.cookie_name';
  if (PREFIXED.test(name)) return 'actions.spec.cookie_prefixed';
  if (RESERVED.has(bare(name))) return 'actions.spec.cookie_framework';
  return null;
}

export interface ActionCookieOptions {
  /** Seconds it lives: 0 deletes it; at most 30 days. Default: until the browser closes. */
  readonly maxAge?: number;
}

export interface QueuedCookie {
  readonly name: string;
  readonly value: string;
  readonly maxAge: number | null;
}

/** Checks one cookie an action queues: a name it declared, a value that cannot break the header, a bounded life. Throws otherwise. */
export function checkCookie(declared: readonly string[], actionId: string, name: string, value: string, options: ActionCookieOptions = {}): QueuedCookie {
  if (!declared.includes(name)) throw new Error(`@solobrand/actions: "${actionId}" sets cookie "${name}", which it does not declare`);
  if (typeof value !== 'string' || value.length > MAX_COOKIE_VALUE || !COOKIE_VALUE.test(value)) {
    throw new Error(`@solobrand/actions: "${actionId}": the value of cookie "${name}" is not a cookie-octet string of up to ${MAX_COOKIE_VALUE} characters`);
  }
  const maxAge = options.maxAge ?? null;
  if (maxAge !== null && !(Number.isSafeInteger(maxAge) && maxAge >= 0 && maxAge <= MAX_COOKIE_SECONDS)) {
    throw new Error(`@solobrand/actions: "${actionId}": cookie "${name}" maxAge is whole seconds from 0 to ${MAX_COOKIE_SECONDS}`);
  }
  return { name, value, maxAge };
}

/** The Set-Cookie line: always HttpOnly, Secure, SameSite=Lax, Path=/. */
export function serializeActionCookie(cookie: QueuedCookie): string {
  return `${cookie.name}=${cookie.value}; Path=/; HttpOnly; Secure; SameSite=Lax${cookie.maxAge !== null ? `; Max-Age=${cookie.maxAge}` : ''}`;
}
