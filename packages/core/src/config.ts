import type { z } from 'zod';
import type { Config, ConfigSection } from './contracts.js';
import { internalError } from './errors.js';

type Env = Readonly<Record<string, unknown>>;
type Tree = Record<string, unknown>;

/** Declares a configuration section: its key, zod schema and defaults. */
export function defineConfig<S extends z.ZodTypeAny>(
  key: string,
  schema: S,
  defaults: z.input<S> | ((env: Env) => z.input<S>),
): ConfigSection<S> {
  if (!key || key.split('.').some((part) => part === '' || UNSAFE_KEYS.has(part))) {
    throw internalError('errors.config.bad_key', { key }, `Invalid config section key "${key}".`);
  }
  const resolve = typeof defaults === 'function' ? (defaults as (env: Env) => z.input<S>) : () => defaults;
  return Object.freeze({ key, schema, defaults: resolve });
}

function isPlainObject(value: unknown): value is Tree {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Keys that would reach a prototype if assigned (SEC-002). Never merged or written. */
export const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

const own = (tree: Tree, key: string): unknown => (Object.prototype.hasOwnProperty.call(tree, key) ? tree[key] : undefined);

/** Defines an own, plain property: never runs the `__proto__` setter. */
function put(tree: Tree, key: string, value: unknown): void {
  Object.defineProperty(tree, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Plain objects merge key by key; anything else (arrays included) is replaced.
 * Safe on untrusted JSON: `__proto__`, `constructor` and `prototype` keys are
 * dropped at every depth and only own properties of `base` are read.
 */
export function deepMerge(base: unknown, override: unknown): unknown {
  if (override === undefined) return isPlainObject(base) ? deepMerge(undefined, base) : base;
  if (!isPlainObject(override)) return override;
  const out: Tree = {};
  if (isPlainObject(base)) {
    for (const [k, v] of Object.entries(base)) if (!UNSAFE_KEYS.has(k)) put(out, k, deepMerge(undefined, v));
  }
  for (const [k, v] of Object.entries(override)) {
    if (UNSAFE_KEYS.has(k)) continue;
    put(out, k, deepMerge(isPlainObject(base) ? own(base, k) : undefined, v));
  }
  return out;
}

const MISSING = Symbol('missing');

function readPath(tree: unknown, path: string): unknown {
  let node: unknown = tree;
  for (const part of path.split('.')) {
    if (!isPlainObject(node) || !Object.prototype.hasOwnProperty.call(node, part)) return MISSING;
    node = node[part];
  }
  return node;
}

function writePath(tree: Tree, path: string, value: unknown): void {
  const parts = path.split('.');
  const last = parts.pop() as string;
  let node = tree;
  for (const part of parts) {
    const next = own(node, part);
    if (!isPlainObject(next)) put(node, part, {});
    node = node[part] as Tree;
  }
  put(node, last, value);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/**
 * The configuration repository. Raw values (from `createApplication({ config })`)
 * are merged over each section's defaults and validated with its schema.
 * Sections defined before boot are validated at boot, all at once; a bad value
 * fails with `AppError('internal', 'errors.config.invalid')` naming the path.
 */
export class ConfigRepository implements Config {
  private readonly sections = new Map<string, ConfigSection>();
  private readonly validated = new Map<string, unknown>();
  private readonly raw: Tree;
  private isValidated = false;

  constructor(
    raw: Readonly<Record<string, unknown>>,
    private readonly env: Env,
  ) {
    this.raw = (deepMerge({}, raw) as Tree | undefined) ?? {};
  }

  /** Adds a section. After `validate()` has run, it is validated right away. */
  define(section: ConfigSection): void {
    const existing = this.sections.get(section.key);
    if (existing && existing !== section && existing.schema !== section.schema) {
      throw internalError(
        'errors.config.duplicate_section',
        { key: section.key },
        `Config section "${section.key}" is defined twice with different schemas.`,
      );
    }
    this.sections.set(section.key, section);
    if (this.isValidated) this.validateOne(section);
  }

  /** Validates every defined section. Throws on the first invalid section. */
  validate(): void {
    for (const section of this.sections.values()) {
      if (!this.validated.has(section.key)) this.validateOne(section);
    }
    this.isValidated = true;
  }

  section<S extends z.ZodTypeAny>(section: ConfigSection<S>): z.output<S> {
    if (!this.sections.has(section.key)) this.define(section);
    if (!this.validated.has(section.key)) this.validateOne(section);
    return this.validated.get(section.key) as z.output<S>;
  }

  get<T = unknown>(path: string): T {
    const value = readPath(this.tree(), path);
    if (value === MISSING) {
      throw internalError('errors.config.missing', { path }, `Config value "${path}" is not set.`);
    }
    return value as T;
  }

  has(path: string): boolean {
    return readPath(this.tree(), path) !== MISSING;
  }

  private tree(): Tree {
    const tree = deepMerge({}, this.raw) as Tree;
    for (const [key, value] of this.validated) writePath(tree, key, value);
    return tree;
  }

  private validateOne(section: ConfigSection): void {
    const override = readPath(this.raw, section.key);
    const input = deepMerge(section.defaults(this.env), override === MISSING ? undefined : override);
    const parsed = section.schema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = [section.key, ...(issue?.path ?? [])].join('.');
      // `errors` holds message keys in the `key?param=value` format (see AppErrorShape.errors).
      const errors: Record<string, string[]> = {};
      for (const i of parsed.error.issues) {
        const p = [section.key, ...i.path].join('.');
        (errors[p] ??= []).push(`errors.config.invalid?path=${encodeURIComponent(p)}&issue=${encodeURIComponent(i.message)}`);
      }
      throw internalError(
        'errors.config.invalid',
        { path, issue: issue?.message ?? 'invalid' },
        `Invalid config at "${path}": ${issue?.message ?? 'invalid'}.`,
        errors,
      );
    }
    this.validated.set(section.key, deepFreeze(parsed.data));
  }
}
