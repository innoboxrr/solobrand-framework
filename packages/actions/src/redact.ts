/** What is kept of an action (audit, previews, idempotency) never carries a secret. */
import { isSecretKey, REDACTED } from '@solobrand/core';
import type { ActionDeclaration } from './contracts.js';
import { ActionFile } from './binary.js';

/** The fields its declaration marks `secret`, in input or output. */
export function secretFieldsOf(decl: ActionDeclaration): ReadonlySet<string> {
  const out = new Set<string>();
  for (const fields of [decl.input, decl.output ?? {}]) {
    for (const [name, spec] of Object.entries(fields)) if (spec.split('|').some((m) => m.trim() === 'secret')) out.add(name);
  }
  return out;
}

const MAX_DEPTH = 8;

/** A copy with secret fields (declared, or secret-looking keys: password, token…) replaced, at any depth. */
export function redact(value: unknown, secrets: ReadonlySet<string>, depth = 0): unknown {
  if (depth > MAX_DEPTH) return REDACTED;
  // A file is kept as its type, size and sha256: never its bytes (P26-22-P6).
  if (value instanceof ActionFile) return value.summary();
  if (Array.isArray(value)) return value.map((v) => redact(v, secrets, depth + 1));
  if (typeof value === 'object' && value !== null) {
    if (value instanceof Date) return value.toISOString();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      Object.defineProperty(out, k, { value: secrets.has(k) || isSecretKey(k) ? REDACTED : redact(v, secrets, depth + 1), enumerable: true });
    }
    return out;
  }
  return value;
}

/** JSON with sorted keys: the same data always gives the same bytes. */
export function canonicalJson(value: unknown): string {
  if (value instanceof ActionFile) return canonicalJson(value.summary());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    if (value instanceof Date) return JSON.stringify(value.toISOString());
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let hex = '';
  for (const b of digest) hex += b.toString(16).padStart(2, '0');
  return hex;
}
