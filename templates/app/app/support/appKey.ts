/**
 * APP_KEY: the secret that signs storage URLs. It must be random, never a
 * sentence or the example's placeholder: a key printed in every generated
 * repository would let anyone mint valid URLs for other users' files.
 *
 * @solobrand/storage refuses weak keys when it signs (`isStrongSecret`); this
 * stricter check is what `sb new` / `sb dev` and your own code can use.
 *
 * Accepted: base64url (or base64) of at least 32 random bytes, e.g. what
 * `sb new` / `sb dev` write, or
 *   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
 */
const ENCODED = /^[A-Za-z0-9_\-+/]+={0,2}$/;
/** 32 bytes in base64 without padding. */
const MIN_LENGTH = 43;
/** A random 43-char base64url string has ~30 distinct characters; a repeated or patterned one far fewer. */
const MIN_DISTINCT = 16;
const PLACEHOLDER = /change|example|secret|placeholder|your|todo|xxx/i;

export function isStrongAppKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length < MIN_LENGTH || !ENCODED.test(value)) return false;
  if (PLACEHOLDER.test(value)) return false;
  return new Set(value).size >= MIN_DISTINCT;
}

/**
 * A fresh key (WebCrypto): 32 random bytes, base64url, that `isStrongAppKey` accepts. Random bytes
 * spell «xxx», «todo» or «your» now and then (about 1 key in 800 has «xxx»): such a draw is thrown
 * away and another one taken, so a generated key is never refused (a test app given one answered
 * 500 `app.errors.app_key_missing` at random).
 */
export function generateAppKey(): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    const key = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (isStrongAppKey(key)) return key;
  }
}
