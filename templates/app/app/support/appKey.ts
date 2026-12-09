/**
 * APP_KEY: the secret that signs storage URLs. It must be random, never a sentence or the example's
 * placeholder: a key printed in every generated repository would let anyone mint valid URLs for
 * other users' files.
 *
 * The rule lives in @solobrand/core (P24-172), the same one SoloBrand uses when it draws a key for
 * an app (`@solobrand/core/app-key-rules.json`): base64url (or base64) of at least 32 random bytes,
 * at least 16 distinct characters, and none of the placeholder words. `generateAppKey` draws again
 * until the key passes, so a generated key is never refused. Make one by hand with
 *   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
 * (and draw again in the rare case it is refused).
 */
export { generateAppKey, isStrongAppKey } from '@solobrand/core';
