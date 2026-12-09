/**
 * The host contract (host 1.x, P24-141.3): the ONLY part of an app a plugin may import, besides
 * `@solobrand/*` and the public entry of the plugins it requires. With it a plugin is agnostic to
 * the app: it installs in any app that provides the parts it declares, without copying code.
 *
 * Every app has a `host/` folder, linked as the package `@solobrand/host` (`"@solobrand/host":
 * "file:./host"` in its package.json), whose package.json says what it provides:
 *
 *   { "name": "@solobrand/host", "private": true, "type": "module",
 *     "host": { "team": "1.0.0", "http": "1.0.0" },
 *     "exports": { "./team": "./team.ts", "./http": "./http.ts" } }
 *
 * A plugin imports `@solobrand/host/<module>` and says which parts it uses in its plugin.json
 * (`"host": { "team": "^1", "site": { "range": "^1", "optional": true } }`); the generator and the
 * boot refuse a plugin that needs a part the app does not provide, or provides in another major.
 *
 * A part is one or more modules (`site` is `site`, for the browser, and `site-shared`, which the
 * Worker may import too). Each module promises the names below; changing a signature is a new
 * major of HOST_VERSION. The simple signatures are typed here (`HostTeam`…) so a facade can check
 * itself (`hostCheck<HostTeam>(team)`); the rich ones (`WebPluginEntry`, `SiteModule`…) are the
 * app's, fixed by name and version.
 */
import type { Container } from '@solobrand/core';
import type { Database } from '@solobrand/db';
import type { HttpContext } from '@solobrand/http';
import type { ManifestIssue } from './manifest.js';

/**
 * 1.1.0: the optional `currency` part (P24-136). 1.2.0: `team` 1.1 adds `requirePermission` and
 * `can` (P24-129). 1.3.0: the optional `media-server` part, `importMedia` on the Worker (P24-114).
 * Each part is versioned on its own in the app's `host/package.json`; this is the
 * highest any part reaches, and its major is the contract's.
 */
export const HOST_VERSION = '1.3.0';

/** Where a module may run: the Worker, the browser, or both. */
export type HostSide = 'worker' | 'web' | 'shared';

export interface HostModule {
  readonly side: HostSide;
  /** The names it must export (values and types). */
  readonly exports: readonly string[];
  /** Names a later minor of the part adds: part version → names, required once the app declares that version or more. */
  readonly since?: Readonly<Record<string, readonly string[]>>;
}

export interface HostPart {
  /** Module name (the `@solobrand/host/<module>` suffix) → what it is. */
  readonly modules: Readonly<Record<string, HostModule>>;
}

export const HOST_PARTS = {
  /**
   * Who may manage the app (owners and admins): 401 without a session, 403 otherwise. 1.1: by
   * permission (the `permissions` plugin manifests declare: `catalog.manage`…), the app deciding which
   * role has which (P24-129).
   */
  team: { modules: { team: { side: 'worker', exports: ['requireManager'], since: { '1.1.0': ['requirePermission', 'can'] } } } },
  /** Request helpers of the Worker. The framework implements them (`hostHttp`): the app re-exports. */
  http: { modules: { http: { side: 'worker', exports: ['bodyOf', 'dbOf', 'nowIso', 'idParam', 'invalid', 'fieldError', 'parseJson'] } } },
  /** Texts in the visitor's or member's language. */
  i18n: { modules: { i18n: { side: 'web', exports: ['t', 'currentLocale', 'useLocale'] } } },
  /** The API client and how its failures read. */
  api: { modules: { api: { side: 'web', exports: ['api', 'useFailure', 'errorsOf', 'translate', 'Page', 'Errors'] } } },
  /** A plugin's web half: what it registers, and which ones are on. */
  plugins: { modules: { plugins: { side: 'web', exports: ['WebPluginEntry', 'webModules'] } } },
  /** Media library uploads. */
  media: { modules: { media: { side: 'web', exports: ['uploadMedia', 'UploadError'] } } },
  /**
   * The media library from the Worker: a plugin stores a file it got from a URL (an AI service's
   * result) as the app's own media. Optional (host 1.3, P24-114).
   */
  'media-server': { modules: { 'media-server': { side: 'worker', exports: ['importMedia'] } } },
  /**
   * The app's currencies when they change at runtime (a setting the owner edits): the base and those
   * it also shows. Optional (host 1.1): without it, app.json's `currency` is the default.
   */
  currency: { modules: { currency: { side: 'worker', exports: ['currencies'] } } },
  /** The public site: its frame, sections and pieces (browser) and how sections and templates are described (shared). */
  site: {
    modules: {
      site: {
        side: 'web',
        exports: ['SiteFrame', 'SectionFrame', 'reader', 'SectionProps', 'setPageMeta', 'useAgency', 'agencyName', 'useSiteEnv', 'useText', 'SiteField', 'SiteNotFound', 'COUNTRIES', 'toE164', 'CtaButton', 'SectionHead', 'cx'],
      },
      'site-shared': { side: 'shared', exports: ['SiteModule', 'Localized', 'FactoryTemplate', 'DemoSource', 'validateLocalized', 'L', 'sec', 'page', 'cta', 'slot', 'demoImage'] },
    },
  },
} as const satisfies Readonly<Record<string, HostPart>>;

export type HostPartName = keyof typeof HOST_PARTS;
export const HOST_PART_NAMES: readonly HostPartName[] = Object.keys(HOST_PARTS) as HostPartName[];

export function isHostPart(name: string): name is HostPartName {
  return Object.prototype.hasOwnProperty.call(HOST_PARTS, name);
}

/** `@solobrand/host/<module>` → the part it belongs to, or null when no part has that module. */
export function hostPartOfModule(module: string): HostPartName | null {
  for (const name of HOST_PART_NAMES) if (Object.prototype.hasOwnProperty.call(HOST_PARTS[name].modules, module)) return name;
  return null;
}

export const HOST_PACKAGE = '@solobrand/host';

// ── The simple signatures (a facade checks itself against them) ────────────

/** Any function: what a signature the contract does not pin down must at least be. */
type AnyFunction = (...args: never[]) => unknown;

/** One problem at a path, with a translation key and its parameters. */
export interface HostIssue {
  readonly path: string;
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface HostTeam {
  readonly requireManager: (ctx: HttpContext) => Promise<unknown>;
}

/** `team` 1.1 (P24-129): permissions, which the app maps to its roles. */
export interface HostTeam11 extends HostTeam {
  /** 401 without a session, 403 when the member's role lacks `permission`; otherwise the principal. */
  readonly requirePermission: (ctx: HttpContext, permission: string) => Promise<unknown>;
  /** Whether the member may (false without a session); never throws for a missing permission. */
  readonly can: (ctx: HttpContext, permission: string) => Promise<boolean>;
}

export interface HostHttp {
  readonly bodyOf: (ctx: HttpContext) => Promise<Readonly<Record<string, unknown>>>;
  readonly dbOf: (ctx: HttpContext) => Database;
  readonly nowIso: (ctx: HttpContext) => string;
  readonly idParam: (ctx: HttpContext, name?: string) => number;
  readonly invalid: (errors: readonly HostIssue[], prefix: string) => Error;
  readonly fieldError: (field: string, key: string, params?: Record<string, string | number>) => Error;
  readonly parseJson: <T>(raw: string | null | undefined, fallback: T) => T;
}

export interface HostI18n {
  readonly t: (key: string, params?: Readonly<Record<string, string | number>>) => string;
  readonly currentLocale: () => string;
  readonly useLocale: () => string;
}

export interface HostApi {
  readonly api: object;
  readonly useFailure: () => (e: unknown) => string | null;
  readonly errorsOf: (e: unknown) => Readonly<Record<string, string>>;
  readonly translate: (message: string) => string;
}

export interface HostCurrency {
  /** The base currency (ISO 4217) and the others prices are also shown in; null: nothing to convert. */
  readonly currencies: (container: Container) => Promise<{ readonly base: string; readonly display: readonly string[] } | null>;
}

export interface HostPlugins {
  readonly webModules: () => readonly unknown[];
}

export interface HostMedia {
  readonly uploadMedia: AnyFunction;
  readonly UploadError: abstract new (...args: never[]) => Error;
}

/** A text in each of the app's languages (the shape of `site-shared`'s `Localized`). */
export interface HostLocalized {
  readonly es: string;
  readonly en: string;
}

/** `media-server` 1.0 (host 1.3, P24-114). */
export interface HostMediaServer {
  /**
   * Downloads `url` (https only) into the app's media library (its R2 bucket and its media table)
   * and answers the new item's id. The app enforces its limits (size per kind, the bytes' real
   * type) and answers 422 (`validation_failed`) on a URL or file it refuses.
   */
  readonly importMedia: (ctx: HttpContext, url: string, options: { readonly kind: 'image' | 'video'; readonly alt?: HostLocalized }) => Promise<{ readonly id: number }>;
}

/**
 * Type-only check of a facade against its signature, at no cost at runtime:
 *
 *   import * as self from './team.js';
 *   hostCheck<HostTeam>(self);
 */
export function hostCheck<T>(module: T): T {
  return module;
}

// ── The app's declaration (`host/package.json`) ───────────────────────────

export interface HostDeclaration {
  /** Part → the version of the contract the app implements. */
  readonly parts: Readonly<Partial<Record<HostPartName, string>>>;
  /** Module → the file it points at (`./team.ts`), relative to `host/`. */
  readonly exports: Readonly<Record<string, string>>;
}

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * Reads `host/package.json`. Every part declared must be known, at a version of HOST_VERSION's
 * major, and export each of its modules (`./<module>`) as a `.ts` file inside `host/`.
 */
export function parseHostDeclaration(json: unknown): { ok: true; declaration: HostDeclaration } | { ok: false; issues: ManifestIssue[] } {
  const issues: ManifestIssue[] = [];
  const pkg = typeof json === 'object' && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  if (pkg === null || pkg['name'] !== HOST_PACKAGE) return { ok: false, issues: [{ path: 'host/package.json', key: 'plugins.host.bad_package', params: { name: HOST_PACKAGE } }] };
  const rawParts = pkg['host'];
  const rawExports = pkg['exports'];
  const parts: Partial<Record<HostPartName, string>> = {};
  const exports: Record<string, string> = {};
  if (typeof rawExports === 'object' && rawExports !== null && !Array.isArray(rawExports)) {
    for (const [key, target] of Object.entries(rawExports as Record<string, unknown>)) {
      if (!key.startsWith('./') || typeof target !== 'string' || !/^\.\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\.tsx?$/.test(target)) {
        issues.push({ path: `host/package.json#exports.${key}`, key: 'plugins.host.bad_export', params: { module: key } });
        continue;
      }
      exports[key.slice(2)] = target;
    }
  }
  if (typeof rawParts !== 'object' || rawParts === null || Array.isArray(rawParts)) {
    issues.push({ path: 'host/package.json#host', key: 'plugins.host.no_parts' });
    return { ok: false, issues };
  }
  const major = HOST_VERSION.split('.')[0];
  for (const [name, version] of Object.entries(rawParts as Record<string, unknown>)) {
    if (!isHostPart(name)) {
      issues.push({ path: `host/package.json#host.${name}`, key: 'plugins.host.unknown_part', params: { part: name, parts: HOST_PART_NAMES.join(', ') } });
      continue;
    }
    if (typeof version !== 'string' || !VERSION.test(version) || version.split('.')[0] !== major) {
      issues.push({ path: `host/package.json#host.${name}`, key: 'plugins.host.bad_version', params: { part: name, version: String(version), host: HOST_VERSION } });
      continue;
    }
    for (const module of Object.keys(HOST_PARTS[name].modules)) {
      if (exports[module] === undefined) issues.push({ path: `host/package.json#exports`, key: 'plugins.host.missing_export', params: { part: name, module } });
    }
    parts[name] = version;
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, declaration: { parts, exports } };
}

/** The names a module's source exports (`export { a, b as c }`, `export function x`…); null when it re-exports `*` (cannot tell). */
export function exportedNames(source: string): Set<string> | null {
  if (/^\s*export\s+\*\s+from\s/m.test(source)) return null;
  const names = new Set<string>();
  for (const m of source.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
    for (const item of (m[1] ?? '').split(',')) {
      const parts = item.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      const name = (parts[1] ?? parts[0] ?? '').trim();
      if (name !== '') names.add(name);
    }
  }
  for (const m of source.matchAll(/^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|abstract\s+class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1] ?? '');
  return names;
}

function versionAtLeast(version: string, floor: string): boolean {
  const a = version.split('.').map(Number);
  const b = floor.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** The names a module must export when its part is declared at `version` (base names plus every later minor's up to it). */
export function hostModuleExports(module: string, version = '1.0.0'): readonly string[] {
  const part = hostPartOfModule(module);
  if (part === null) return [];
  const m = (HOST_PARTS[part].modules as Readonly<Record<string, HostModule>>)[module];
  if (m === undefined) return [];
  const later = Object.entries(m.since ?? {}).filter(([v]) => versionAtLeast(version, v)).flatMap(([, names]) => names);
  return [...m.exports, ...later];
}

/** What a module's source misses of what its part promises at the version the app declares (default 1.0.0). */
export function missingHostExports(module: string, source: string, version?: string): string[] {
  if (hostPartOfModule(module) === null) return [];
  const names = exportedNames(source);
  if (names === null) return [];
  return hostModuleExports(module, version).filter((n) => !names.has(n));
}
