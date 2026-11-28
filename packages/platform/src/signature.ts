/**
 * Event signatures. THE wire format SoloBrand verifies:
 *
 *     X-SoloBrand-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(key, `${t}.${body}`)>
 *
 * - `key` is the event source's signing key (`SOLOBRAND_EVENTS_KEY`), as UTF-8 bytes.
 * - `body` is the exact request body (JSON, UTF-8) — verify BEFORE parsing it.
 * - `t` is fresh on every attempt; the event `id` (ULID) is stable across retries, so a
 *   receiver dedupes on `id` and rejects a `t` outside its tolerance (default 300 s) as a replay.
 */
export const SIGNATURE_HEADER = 'X-SoloBrand-Signature';
export const SIGNATURE_VERSION = 'v1';
/** Default replay window a receiver should apply, in seconds. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

const encoder = new TextEncoder();

async function hmacHex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message)));
  let hex = '';
  for (const b of mac) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** The header value for `body` signed at `timestamp` (unix seconds). */
export async function signEvent(key: string, timestamp: number, body: string): Promise<string> {
  return `t=${timestamp},${SIGNATURE_VERSION}=${await hmacHex(key, `${timestamp}.${body}`)}`;
}

/** Parses `t=…,v1=…`; null when malformed. */
export function parseSignatureHeader(header: string): { timestamp: number; signatures: string[] } | null {
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 1) return null;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name === 't') {
      if (!/^\d{1,12}$/.test(value)) return null;
      timestamp = Number(value);
    } else if (name === SIGNATURE_VERSION) {
      if (!/^[0-9a-f]{64}$/.test(value)) return null;
      signatures.push(value);
    }
  }
  if (timestamp === undefined || signatures.length === 0) return null;
  return { timestamp, signatures };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verifies a signature header the way SoloBrand does (exported so both sides share one
 * implementation and tests can prove it). Constant-time compare; rejects stale timestamps.
 */
export async function verifyEventSignature(
  key: string,
  header: string | null | undefined,
  body: string,
  options: { now?: number; toleranceSeconds?: number } = {},
): Promise<boolean> {
  if (!header) return false;
  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const tolerance = options.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS;
  if (Math.abs(now - parsed.timestamp) > tolerance) return false;
  const expected = await hmacHex(key, `${parsed.timestamp}.${body}`);
  let match = false;
  for (const s of parsed.signatures) if (constantTimeEqual(s, expected)) match = true;
  return match;
}
