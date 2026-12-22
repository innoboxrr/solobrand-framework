/**
 * Sign-in through SoloBrand for the users of an app (P24-35): Google, or a one-time email
 * link, without the app registering an OAuth client or keeping a secret.
 *
 * It is a code exchange, done from the app's SERVER with its services token:
 *  1. `beginIdentity` calls `identity.login` with a fresh `state` and remembers that state in
 *     a short-lived `__Host-` cookie on THIS visitor; it answers where to send the visitor
 *     (Google) or that the email link went out.
 *  2. The visitor comes back to `returnTo` with `?sb_identity_code=…&state=…`.
 *  3. `completeIdentity` checks the state against the cookie (one browser, one attempt),
 *     redeems the code ONCE with `identity.verify`, and answers who the visitor is. Creating
 *     or finding the app's own user, and its session, stays with the app.
 *
 * `services` is anything with `services.call` — the `PlatformClient` of `@solobrand/platform`
 * fits — so this package does not depend on the platform package.
 */
import type { AppErrorShape, Result } from '@solobrand/core';
import { readCookie, serializeSessionCookie } from '../sessions/cookie.js';
import { randomToken, timingSafeEqual } from '../crypto/index.js';
import { IDENTITY_COOKIE } from '../cookies.js';

export { IDENTITY_COOKIE };

/** The state lives as long as SoloBrand's link or Google entry (15 min). */
export const IDENTITY_COOKIE_SECONDS = 15 * 60;

export type IdentityProvider = 'google' | 'email';

export interface IdentityServices {
  readonly services: {
    call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>): Promise<Result<O>>;
  };
}

export interface BeginIdentityInput {
  readonly provider: IdentityProvider;
  /** https, on THIS app's address (its sbapp host or its own domain). */
  readonly returnTo: string;
  /** Required for `email`. */
  readonly email?: string;
}

export interface BegunIdentity {
  /** Where to send the visitor (Google); null for an email link. */
  readonly redirectTo: string | null;
  /** The email link went out. */
  readonly sent: boolean;
  /** Set it on the response: it carries the state for `completeIdentity`. */
  readonly setCookie: string;
}

/** Only what the app needs to find or create its user: nothing to keep that it should not. */
export interface VerifiedIdentity {
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: string | null;
  readonly provider: IdentityProvider;
  /** Stable per app and email, different in another app. */
  readonly sub: string;
}

export interface CompletedIdentity {
  readonly identity: VerifiedIdentity;
  /** Set it on the response: it clears the state cookie. */
  readonly clearCookie: string;
}

const COOKIE = { name: IDENTITY_COOKIE, sameSite: 'Lax' as const };

function fail(code: AppErrorShape['code'], status: number, messageKey: string): Result<never> {
  return { ok: false, error: { code, status, messageKey } };
}

export async function beginIdentity(platform: IdentityServices, input: BeginIdentityInput): Promise<Result<BegunIdentity>> {
  if (input.provider === 'email' && !input.email) return fail('validation_failed', 422, 'auth.identity.email_required');

  const state = randomToken();
  const answer = await platform.services.call<{ url?: string | null; sent?: boolean }>('identity.login', {
    provider: input.provider,
    return_to: input.returnTo,
    state,
    ...(input.provider === 'email' ? { email: input.email } : {}),
  });
  if (!answer.ok) return answer;

  const url = typeof answer.value.url === 'string' ? answer.value.url : null;
  if (input.provider === 'google' && url === null) return fail('unavailable', 502, 'auth.identity.no_url');

  return {
    ok: true,
    value: {
      redirectTo: url,
      sent: answer.value.sent === true,
      setCookie: serializeSessionCookie(COOKIE, state, IDENTITY_COOKIE_SECONDS),
    },
  };
}

export async function completeIdentity(platform: IdentityServices, request: Request): Promise<Result<CompletedIdentity>> {
  const query = new URL(request.url).searchParams;
  const clearCookie = serializeSessionCookie(COOKIE, '', 0);
  const remembered = readCookie(request.headers.get('cookie'), IDENTITY_COOKIE);
  const state = query.get('state') ?? '';

  // Not this browser's attempt (or replayed): never redeem a code for someone else.
  if (remembered === null || state === '' || !timingSafeEqual(remembered, state)) {
    return fail('invalid_state', 409, 'auth.identity.state_mismatch');
  }

  const error = query.get('sb_identity_error');
  if (error !== null) return fail('unauthenticated', 401, `auth.identity.${error === 'email_not_verified' || error === 'cancelled' ? error : 'failed'}`);

  const code = query.get('sb_identity_code') ?? '';
  if (!/^[A-Za-z0-9]{48}$/.test(code)) return fail('validation_failed', 422, 'auth.identity.code_missing');

  const answer = await platform.services.call<{ email?: unknown; email_verified?: unknown; name?: unknown; provider?: unknown; sub?: unknown }>('identity.verify', { code, state });
  if (!answer.ok) return answer;

  const v = answer.value;
  if (typeof v.email !== 'string' || v.email === '' || typeof v.sub !== 'string' || (v.provider !== 'google' && v.provider !== 'email')) {
    return fail('unavailable', 502, 'auth.identity.bad_answer');
  }

  return {
    ok: true,
    value: {
      identity: {
        email: v.email,
        emailVerified: v.email_verified === true,
        name: typeof v.name === 'string' ? v.name : null,
        provider: v.provider,
        sub: v.sub,
      },
      clearCookie,
    },
  };
}
