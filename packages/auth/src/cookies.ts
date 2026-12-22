/**
 * Every cookie the framework itself sets (auth, buyers, the MCP's OAuth): ONE list, the source the
 * other packages read (P26-22-P6, SB·6). An action may declare cookies of its own (`cookies` in its
 * declaration); `@solobrand/actions` refuses any name here, with or without its `__Host-` prefix.
 * A new framework cookie is added HERE, never written as a literal elsewhere.
 */

/** The team's session (`auth.session.cookie` may rename it, always `__Host-`). */
export const SESSION_COOKIE = '__Host-sb_session';
/** The state of a SoloBrand identity sign-in (an e-mail link or Google), 15 minutes. */
export const IDENTITY_COOKIE = '__Host-sb_identity';
/** The known-device cookie (OWASP device cookies): exempts its browser from the account-wide login counter. */
export const DEVICE_COOKIE = '__Host-sb_device';
/** A buyer's session (@solobrand/buyers). */
export const BUYER_COOKIE = 'sb_buyer';
/** Where a buyer lands after signing in (@solobrand/buyers), 15 minutes. */
export const BUYER_NEXT_COOKIE = 'sb_buyer_next';

export const FRAMEWORK_COOKIES: readonly string[] = Object.freeze([SESSION_COOKIE, IDENTITY_COOKIE, DEVICE_COOKIE, BUYER_COOKIE, BUYER_NEXT_COOKIE]);
