/**
 * APP_KEY rules (P24-172), in ONE place: what a key must be for an app to accept it. The same rule
 * is published as data, `@solobrand/core/app-key-rules.json` (contract `app-key-rules@1`, with
 * vectors), so SoloBrand's `AppPlatformSecrets::newAppKey` can prove it draws keys this rule accepts;
 * a test keeps the JSON and these constants equal. Never relaxed without the owner's word.
 *
 * A key: base64url (or base64) of at least 32 random bytes — ≥ 43 characters of [A-Za-z0-9_-+/]
 * (optional `=` padding), ≥ 16 distinct characters, and none of the placeholder words anywhere
 * (case-insensitive). Random bytes spell one of them about once in 800 keys: `generateAppKey` draws
 * again until the key passes, so a generated key is never refused.
 *
 * @solobrand/storage keeps its own, separate check for the signing secret (`isStrongSecret`); a key
 * this rule accepts and `generateAppKey` draws passes it too.
 */
export const APP_KEY_RULES = {
  contract: 'app-key-rules@1',
  minLength: 43,
  /** The whole key (padding included) must match this. */
  alphabet: '^[A-Za-z0-9_\\-+/]+={0,2}$',
  minDistinct: 16,
  /** Case-insensitive substrings a key must not contain. */
  words: ['change', 'example', 'secret', 'placeholder', 'your', 'todo', 'xxx'],
} as const;

const ALPHABET = new RegExp(APP_KEY_RULES.alphabet);
const WORDS = new RegExp(APP_KEY_RULES.words.join('|'), 'i');

export function isStrongAppKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length < APP_KEY_RULES.minLength || !ALPHABET.test(value)) return false;
  if (WORDS.test(value)) return false;
  return new Set(value).size >= APP_KEY_RULES.minDistinct;
}

/** A fresh key (WebCrypto): 32 random bytes, base64url, drawn again until `isStrongAppKey` accepts it. */
export function generateAppKey(): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    const key = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (isStrongAppKey(key)) return key;
  }
}
