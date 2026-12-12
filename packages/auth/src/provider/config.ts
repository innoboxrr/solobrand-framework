import { AppError } from '@solobrand/core';
import type { AuthConfig } from '../contracts.js';
import { DEFAULT_PBKDF2_ITERATIONS } from '../passwords/index.js';
import { DEFAULT_SESSION_CONFIG } from '../sessions/index.js';

/** Defaults. `passwords.iterations` is 100 000, the Workers PBKDF2 cap (see CONTRACT-CHANGES.md). */
export const DEFAULT_AUTH_CONFIG: Omit<AuthConfig, 'appUrl'> = {
  session: DEFAULT_SESSION_CONFIG,
  tokens: { enabled: true, scopes: [], defaultTtlDays: 90, prefix: 'sb_' },
  passwords: { minLength: 8, rejectCommon: false, iterations: DEFAULT_PBKDF2_ITERATIONS },
  verification: { required: false, ttlMinutes: 24 * 60 },
  reset: { ttlMinutes: 60 },
  throttle: { maxAttempts: 5, decaySeconds: 15 * 60 },
  registration: 'open',
};

/** A section-by-section partial: `{ throttle: { maxAttempts: 3 } }` keeps decaySeconds. */
export type AuthConfigInput = { readonly [K in keyof AuthConfig]?: AuthConfig[K] extends object ? Partial<AuthConfig[K]> : AuthConfig[K] };

const SECTIONS = ['session', 'tokens', 'passwords', 'verification', 'reset', 'throttle'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function invalid(path: string): never {
  throw new AppError('internal', 'auth.config_invalid', { params: { path } });
}

const positiveInt = (v: unknown, path: string, max = Number.MAX_SAFE_INTEGER): void => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > max) invalid(path);
};

/**
 * Merges defaults ← each source in order (app config `auth`, then the
 * provider's argument) and validates the result once, at boot. A bad value
 * fails the boot naming its path, never halfway through a login.
 */
export function resolveAuthConfig(sources: readonly unknown[], env: Readonly<Record<string, unknown>> = {}): AuthConfig {
  const merged: Record<string, unknown> = {};
  for (const section of SECTIONS) merged[section] = { ...DEFAULT_AUTH_CONFIG[section] };
  merged.registration = DEFAULT_AUTH_CONFIG.registration;
  merged.appUrl = typeof env.APP_URL === 'string' ? env.APP_URL : undefined;
  for (const source of sources) {
    if (source === undefined || source === null) continue;
    if (!isRecord(source)) invalid('auth');
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined) continue;
      if ((SECTIONS as readonly string[]).includes(key)) {
        if (!isRecord(value)) invalid(key);
        merged[key] = { ...(merged[key] as Record<string, unknown>), ...value };
      } else if (key === 'appUrl' || key === 'registration') merged[key] = value;
      else invalid(key);
    }
  }
  return validate(merged);
}

function validate(c: Record<string, unknown>): AuthConfig {
  const session = c.session as Record<string, unknown>;
  // AUD-31: `__Host-` makes the browser refuse a Domain, a non-Secure origin and any Path but `/`,
  // so a sibling subdomain can neither read nor plant (toss) the session cookie.
  if (typeof session.cookie !== 'string' || !/^__Host-[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(session.cookie)) invalid('session.cookie');
  positiveInt(session.idleMinutes, 'session.idleMinutes');
  positiveInt(session.absoluteDays, 'session.absoluteDays', 400);
  if (session.sameSite !== 'Lax' && session.sameSite !== 'Strict') invalid('session.sameSite');

  const tokens = c.tokens as Record<string, unknown>;
  if (typeof tokens.enabled !== 'boolean') invalid('tokens.enabled');
  if (!Array.isArray(tokens.scopes) || !tokens.scopes.every((s) => typeof s === 'string' && /^[A-Za-z0-9_.:*-]{1,64}$/.test(s))) invalid('tokens.scopes');
  if (tokens.defaultTtlDays !== null) positiveInt(tokens.defaultTtlDays, 'tokens.defaultTtlDays', 3650);
  if (typeof tokens.prefix !== 'string' || !/^[a-z][a-z0-9]{0,15}_$/.test(tokens.prefix)) invalid('tokens.prefix');

  const passwords = c.passwords as Record<string, unknown>;
  positiveInt(passwords.minLength, 'passwords.minLength', 256);
  if ((passwords.minLength as number) < 8) invalid('passwords.minLength');
  if (typeof passwords.rejectCommon !== 'boolean') invalid('passwords.rejectCommon');
  positiveInt(passwords.iterations, 'passwords.iterations');

  const verification = c.verification as Record<string, unknown>;
  if (typeof verification.required !== 'boolean') invalid('verification.required');
  positiveInt(verification.ttlMinutes, 'verification.ttlMinutes', 60 * 24 * 30);
  positiveInt((c.reset as Record<string, unknown>).ttlMinutes, 'reset.ttlMinutes', 60 * 24);

  const throttle = c.throttle as Record<string, unknown>;
  positiveInt(throttle.maxAttempts, 'throttle.maxAttempts', 1000);
  positiveInt(throttle.decaySeconds, 'throttle.decaySeconds', 86_400);

  if (c.registration !== 'open' && c.registration !== 'invite' && c.registration !== 'closed') invalid('registration');

  if (typeof c.appUrl !== 'string') invalid('appUrl');
  let url: URL;
  try {
    url = new URL(c.appUrl);
  } catch {
    return invalid('appUrl');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) invalid('appUrl');

  return Object.freeze({
    session: Object.freeze({ ...session }),
    tokens: Object.freeze({ ...tokens, scopes: Object.freeze([...(tokens.scopes as string[])]) }),
    passwords: Object.freeze({ ...passwords }),
    verification: Object.freeze({ ...verification }),
    reset: Object.freeze({ ...(c.reset as Record<string, unknown>) }),
    throttle: Object.freeze({ ...throttle }),
    registration: c.registration,
    appUrl: url.origin,
  }) as AuthConfig;
}
