/**
 * Secret settings at rest: AES-GCM-256 with a key derived (HKDF-SHA-256) from the app's
 * APP_KEY, one IV per value, and the plugin id + setting key as additional data, so a
 * ciphertext copied into another plugin's or another setting's row does not decrypt.
 * Format: `v1.<iv>.<ciphertext>` (base64url). WebCrypto only: runs in Workers and Node.
 */
import { AppError } from '@solobrand/core';

const INFO = new TextEncoder().encode('solobrand.plugins.settings.v1');
const SALT = new TextEncoder().encode('solobrand.plugins');

export function isStrongAppKey(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 32;
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    const raw = atob(padded);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export interface SecretBox {
  seal(plaintext: string, context: string): Promise<string>;
  /** `null` when the value is not ours or was tampered with. */
  open(sealed: string, context: string): Promise<string | null>;
}

export function createSecretBox(appKey: string): SecretBox {
  if (!isStrongAppKey(appKey)) throw new AppError('internal', 'plugins.errors.app_key_missing');
  let key: Promise<CryptoKey> | null = null;
  const derive = (): Promise<CryptoKey> => {
    key ??= crypto.subtle
      .importKey('raw', new TextEncoder().encode(appKey), 'HKDF', false, ['deriveKey'])
      .then((base) => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: INFO }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
    return key;
  };
  return {
    async seal(plaintext, context) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context) }, await derive(), new TextEncoder().encode(plaintext));
      return `v1.${b64url(iv)}.${b64url(new Uint8Array(ct))}`;
    },
    async open(sealed, context) {
      const parts = sealed.split('.');
      if (parts.length !== 3 || parts[0] !== 'v1') return null;
      const iv = fromB64url(parts[1] ?? '');
      const ct = fromB64url(parts[2] ?? '');
      if (iv === null || ct === null || iv.length !== 12) return null;
      try {
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context) }, await derive(), ct);
        return new TextDecoder().decode(pt);
      } catch {
        return null;
      }
    },
  };
}
