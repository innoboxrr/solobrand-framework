/**
 * @solobrand/core — public contracts (FROZEN by F0, see CONTRIBUTING.md).
 *
 * Runtime-agnostic: nothing here knows HTTP, D1 or Workers. Every other
 * package builds on these types; changing one is a coordinated change.
 */
import type { z } from 'zod';

// ── Dependency injection ────────────────────────────────────────────────

/** A typed key for the container. Create with `token<T>('name')`. */
export type Token<T> = symbol & { readonly __type?: T };

export type Factory<T> = (container: Container) => T;

export interface Container {
  /** A new instance on every `make()`. */
  bind<T>(token: Token<T>, factory: Factory<T>): void;
  /** One instance per container (the request scope for request-scoped bindings). */
  singleton<T>(token: Token<T>, factory: Factory<T>): void;
  /** An already-built value. */
  instance<T>(token: Token<T>, value: T): void;
  /** Throws `AppError('internal')` naming the token when nothing is bound. */
  make<T>(token: Token<T>): T;
  has(token: Token<unknown>): boolean;
  /** A child container: sees the parent's bindings, its own singletons are its own. */
  scope(): Container;
}

/** Like Laravel: `register()` only binds, `boot()` may use what others bound. */
export interface ServiceProvider {
  readonly name: string;
  register(app: Application): void | Promise<void>;
  boot?(app: Application): void | Promise<void>;
}

export interface Application extends Container {
  readonly config: Config;
  /** The Worker `env` (bindings: DB, FILES, secrets, vars). */
  readonly env: Readonly<Record<string, unknown>>;
  readonly events: EventBus;
  readonly i18n: Translator;
  readonly clock: Clock;
  readonly logger: Logger;
  register(provider: ServiceProvider): void;
  /** Registers then boots every provider once; idempotent. */
  boot(): Promise<void>;
  readonly booted: boolean;
}

// ── Configuration ──────────────────────────────────────────────────────

/**
 * Configuration is validated ONCE at boot against each section's schema.
 * A bad value fails the boot with the path, never halfway through a request.
 */
export interface ConfigSection<S extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly key: string;
  readonly schema: S;
  /** Default values; `env` lets a section read Worker vars. */
  readonly defaults: (env: Readonly<Record<string, unknown>>) => z.input<S>;
}

export interface Config {
  get<T = unknown>(path: string): T;
  section<S extends z.ZodTypeAny>(section: ConfigSection<S>): z.output<S>;
  has(path: string): boolean;
}

// ── Errors as values ───────────────────────────────────────────────────

/** Stable codes. A client may branch on them; never rename one. */
export type ErrorCode =
  | 'validation_failed'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'csrf_mismatch'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'invalid_state'
  | 'unavailable'
  | 'internal';

export type Result<T, E = AppErrorShape> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export interface AppErrorShape {
  readonly code: ErrorCode;
  /** HTTP status the code maps to (validation_failed → 422, …). */
  readonly status: number;
  /** Translation key, never a sentence; the response renders it. */
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, string | number>>;
  /**
   * Field → message keys (validation). Each entry is a translation key, with its
   * params (if any) appended query-string style: `key?param=value&other=value`,
   * names and values `encodeURIComponent`-encoded, e.g. `validation.max.string?max=255`.
   * Without params it is the bare key. `@solobrand/validation` exports
   * `formatMessageKey` / `parseMessageKey` / `translateErrors` for this format.
   */
  readonly errors?: Readonly<Record<string, readonly string[]>>;
}

// ── Events ─────────────────────────────────────────────────────────────

export type Listener<P> = (payload: P, app: Application) => void | Promise<void>;

export interface EventBus {
  on<P>(event: string, listener: Listener<P>): () => void;
  /** Listeners run in order; one that throws is reported and the rest still run. */
  emit<P>(event: string, payload: P): Promise<void>;
}

// ── i18n, clock, logging ───────────────────────────────────────────────

export type Locale = 'es' | 'en' | (string & {});

export interface Translator {
  readonly locale: Locale;
  t(key: string, params?: Readonly<Record<string, string | number>>): string;
  withLocale(locale: Locale): Translator;
  add(locale: Locale, messages: Readonly<Record<string, string>>): void;
  /** Whether `locale` itself (no fallback) has `key`: lets a provider add defaults without overriding the app's texts. */
  has?(locale: Locale, key: string): boolean;
}

export interface Clock {
  now(): Date;
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

// ── Well-known tokens ──────────────────────────────────────────────────

export interface CoreTokens {
  readonly app: Token<Application>;
  readonly config: Token<Config>;
  readonly events: Token<EventBus>;
  readonly i18n: Token<Translator>;
  readonly clock: Token<Clock>;
  readonly logger: Token<Logger>;
}
