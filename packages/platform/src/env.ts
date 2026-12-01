import { AppError } from '@solobrand/core';

/**
 * The Worker vars/secrets @solobrand/platform reads, in two independent parts:
 *
 *   - events (CRM events, sales, the outbox and its cron): SOLOBRAND_EVENTS_URL + SOLOBRAND_EVENTS_KEY;
 *   - services (`services.call`, mail): SOLOBRAND_SERVICES_URL + SOLOBRAND_APP_TOKEN.
 *
 * An app linked only as an event source has the first two; its events go out all the same.
 */
export const EVENTS_ENV_KEYS = ['SOLOBRAND_EVENTS_URL', 'SOLOBRAND_EVENTS_KEY'] as const;

/**
 * The event types the app's CRM source accepts, comma separated. SoloBrand writes it when it links
 * the app to its source and again when someone switches an optional event on or off for this app
 * (e.g. `user.registered`). Missing means none: an optional event is OFF unless it is listed here.
 */
export const EVENTS_TYPES_KEY = 'SOLOBRAND_EVENTS_TYPES';

/** The types listed in `SOLOBRAND_EVENTS_TYPES` (empty when it is missing or not a string). */
export function readEnabledEventTypes(env: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const raw = env[EVENTS_TYPES_KEY];
  if (typeof raw !== 'string') return new Set();
  return new Set(raw.split(',').map((t) => t.trim()).filter((t) => t !== ''));
}
export const SERVICES_ENV_KEYS = ['SOLOBRAND_SERVICES_URL', 'SOLOBRAND_APP_TOKEN'] as const;
/** All four (events + services): what `readPlatformEnv` and `strict: true` require. */
export const PLATFORM_ENV_KEYS = [...EVENTS_ENV_KEYS, ...SERVICES_ENV_KEYS] as const;

export type PlatformEnvKey = (typeof PLATFORM_ENV_KEYS)[number];

export interface EventsEnv {
  readonly eventsUrl: URL;
  readonly eventsKey: string;
}

export interface ServicesEnv {
  readonly servicesUrl: URL;
  readonly appToken: string;
}

export interface PlatformEnv extends EventsEnv, ServicesEnv {}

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

function missingOf(env: Readonly<Record<string, unknown>>, keys: readonly PlatformEnvKey[]): PlatformEnvKey[] {
  return keys.filter((k) => {
    const v = env[k];
    return typeof v !== 'string' || v.trim() === '';
  });
}

function missingError(missing: readonly string[]): AppError {
  const list = missing.join(', ');
  const error = new AppError('internal', 'platform.env_missing', { params: { missing: list } });
  error.message = `@solobrand/platform: missing Worker env ${list} (set them with wrangler secret put / vars).`;
  return error;
}

function invalidError(invalid: readonly string[]): AppError {
  const list = invalid.join(', ');
  const error = new AppError('internal', 'platform.env_invalid', { params: { invalid: list } });
  error.message = `@solobrand/platform: invalid Worker env: ${list}.`;
  return error;
}

const get = (env: Readonly<Record<string, unknown>>, k: PlatformEnvKey): string => (env[k] as string).trim();

function eventsPart(env: Readonly<Record<string, unknown>>, invalid: string[]): EventsEnv | undefined {
  const eventsUrl = checkUrl('SOLOBRAND_EVENTS_URL', get(env, 'SOLOBRAND_EVENTS_URL'), invalid);
  const eventsKey = get(env, 'SOLOBRAND_EVENTS_KEY');
  if (eventsKey.length < MIN_EVENTS_KEY_LENGTH) invalid.push(`SOLOBRAND_EVENTS_KEY (shorter than ${MIN_EVENTS_KEY_LENGTH} chars)`);
  return eventsUrl && eventsKey.length >= MIN_EVENTS_KEY_LENGTH ? { eventsUrl, eventsKey } : undefined;
}

function servicesPart(env: Readonly<Record<string, unknown>>, invalid: string[]): ServicesEnv | undefined {
  const servicesUrl = checkUrl('SOLOBRAND_SERVICES_URL', get(env, 'SOLOBRAND_SERVICES_URL'), invalid);
  return servicesUrl ? { servicesUrl, appToken: get(env, 'SOLOBRAND_APP_TOKEN') } : undefined;
}

/**
 * The events part (CRM events, sales, the outbox): SOLOBRAND_EVENTS_URL + SOLOBRAND_EVENTS_KEY
 * only. Throws `platform.env_missing` (naming every missing var, never values) or `platform.env_invalid`.
 */
export function readEventsEnv(env: Readonly<Record<string, unknown>>): EventsEnv {
  const missing = missingOf(env, EVENTS_ENV_KEYS);
  if (missing.length > 0) throw missingError(missing);
  const invalid: string[] = [];
  const events = eventsPart(env, invalid);
  if (events === undefined) throw invalidError(invalid);
  return events;
}

/** The services part (`services.call`, mail): SOLOBRAND_SERVICES_URL + SOLOBRAND_APP_TOKEN only. Same errors. */
export function readServicesEnv(env: Readonly<Record<string, unknown>>): ServicesEnv {
  const missing = missingOf(env, SERVICES_ENV_KEYS);
  if (missing.length > 0) throw missingError(missing);
  const invalid: string[] = [];
  const services = servicesPart(env, invalid);
  if (services === undefined) throw invalidError(invalid);
  return services;
}

/**
 * Both parts at once (what `strict: true` checks). Throws `AppError('internal', 'platform.env_missing')`
 * listing EVERY missing name (never their values), or `platform.env_invalid`.
 */
export function readPlatformEnv(env: Readonly<Record<string, unknown>>): PlatformEnv {
  const missing = missingOf(env, PLATFORM_ENV_KEYS);
  if (missing.length > 0) throw missingError(missing);
  const invalid: string[] = [];
  const events = eventsPart(env, invalid);
  const services = servicesPart(env, invalid);
  if (events === undefined || services === undefined) throw invalidError(invalid);
  return { ...events, ...services };
}
