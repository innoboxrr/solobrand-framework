import { AppError } from '@solobrand/core';

/** The Worker vars/secrets @solobrand/platform reads. All are required. */
export const PLATFORM_ENV_KEYS = ['SOLOBRAND_EVENTS_URL', 'SOLOBRAND_EVENTS_KEY', 'SOLOBRAND_SERVICES_URL', 'SOLOBRAND_APP_TOKEN'] as const;

export type PlatformEnvKey = (typeof PLATFORM_ENV_KEYS)[number];

export interface PlatformEnv {
  readonly eventsUrl: URL;
  readonly eventsKey: string;
  readonly servicesUrl: URL;
  readonly appToken: string;
}

/** Minimum length of the events signing key (an HMAC key shorter than this is guessable). */
export const MIN_EVENTS_KEY_LENGTH = 16;

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

function checkUrl(name: PlatformEnvKey, raw: string, invalid: string[]): URL | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    invalid.push(`${name} (not a URL)`);
    return undefined;
  }
  // The app token and signed events only travel over https (http only to localhost, for dev).
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    invalid.push(`${name} (must be https)`);
    return undefined;
  }
  if (url.username || url.password) {
    invalid.push(`${name} (must not carry credentials)`);
    return undefined;
  }
  if (url.search || url.hash) {
    invalid.push(`${name} (must not have a query or fragment)`);
    return undefined;
  }
  return url;
}

/**
 * Reads and checks the platform env once. Throws `AppError('internal', 'platform.env_missing')`
 * listing EVERY missing name (never their values), or `platform.env_invalid`.
 */
export function readPlatformEnv(env: Readonly<Record<string, unknown>>): PlatformEnv {
  const missing = PLATFORM_ENV_KEYS.filter((k) => {
    const v = env[k];
    return typeof v !== 'string' || v.trim() === '';
  });
  if (missing.length > 0) {
    const list = missing.join(', ');
    const error = new AppError('internal', 'platform.env_missing', { params: { missing: list } });
    error.message = `@solobrand/platform: missing Worker env ${list} (set them with wrangler secret put / vars).`;
    throw error;
  }
  const get = (k: PlatformEnvKey): string => (env[k] as string).trim();
  const invalid: string[] = [];
  const eventsUrl = checkUrl('SOLOBRAND_EVENTS_URL', get('SOLOBRAND_EVENTS_URL'), invalid);
  const servicesUrl = checkUrl('SOLOBRAND_SERVICES_URL', get('SOLOBRAND_SERVICES_URL'), invalid);
  const eventsKey = get('SOLOBRAND_EVENTS_KEY');
  if (eventsKey.length < MIN_EVENTS_KEY_LENGTH) invalid.push(`SOLOBRAND_EVENTS_KEY (shorter than ${MIN_EVENTS_KEY_LENGTH} chars)`);
  if (invalid.length > 0 || !eventsUrl || !servicesUrl) {
    const list = invalid.join(', ');
    const error = new AppError('internal', 'platform.env_invalid', { params: { invalid: list } });
    error.message = `@solobrand/platform: invalid Worker env: ${list}.`;
    throw error;
  }
  return { eventsUrl, eventsKey, servicesUrl, appToken: get('SOLOBRAND_APP_TOKEN') };
}
