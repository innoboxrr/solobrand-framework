/**
 * @solobrand/generator — public contracts (FROZEN by F0).
 *
 * `app.json` → every piece, deterministically: same input, same bytes.
 * Business logic goes only inside huecos:
 *
 *   // @hueco store.handle
 *   ...the app's code...
 *   // @fin-hueco
 *
 * The manifest records each generated file's hash computed WITH huecos
 * emptied, so `guard` can tell "code changed inside a hueco" (allowed) from
 * "the generated skeleton was edited" (refused).
 */

// ── app.json ───────────────────────────────────────────────────────────

import type { ActionSpec } from '@solobrand/actions';

/** A field: `"string|max:120"`, `"integer|min:1"`, `"money"`, `"enum:a,b,c"`, `"datetime|nullable"`. */
export type FieldSpec = string;

export type ActionName = 'index' | 'show' | 'store' | 'update' | 'destroy';

/** What creating or editing a row is for a key of the app's MCP (`approval` of @solobrand/actions); without it, a person approves it. */
export type ModelApproval = 'none' | 'publish' | 'write' | 'purchase' | 'money' | 'access';

export interface ModelSpec {
  readonly fields: Readonly<Record<string, FieldSpec>>;
  readonly belongs_to?: readonly string[];
  readonly has_many?: readonly string[];
  readonly actions?: readonly ActionName[];
  /**
   * Who may do what. `owner` names the column holding the user id: only the
   * owner sees and changes the row, and someone else gets 404 (never 403).
   * `public` lists actions anyone may call. Anything not granted is denied.
   */
  readonly policy?: { readonly owner?: string; readonly public?: readonly ActionName[]; readonly scopes?: Partial<Record<ActionName, string>>; readonly approval?: Partial<Record<'store' | 'update', ModelApproval>> };
  /** CRM events emitted after an action succeeds: `{ "store": "booking.created" }`. */
  readonly events?: Partial<Record<ActionName, string>>;
  readonly soft_deletes?: boolean;
  readonly searchable?: readonly string[];
  readonly ui?: boolean; // default true: generate the React module
  /** snake_case plural when the locale's rule gets it wrong: `Lead` in a Spanish app → `"leads"`. */
  readonly plural?: string;
  /**
   * What deleting a `belongs_to` parent does to this model's rows: `{ "Property": "cascade" }`.
   * Default `restrict` (the delete fails while children exist). The owner column always cascades.
   */
  readonly on_delete?: Readonly<Record<string, 'cascade' | 'restrict'>>;
  /** Fields that hold the CRM contact sent with this model's events: `{ "name": "name", "phone": "phone" }`. */
  readonly contact?: { readonly name?: string; readonly email?: string; readonly phone?: string };
  /**
   * What a person reads, per locale (P24-135): identifiers stay in English and the interface
   * speaks each language. Anything missing falls back to the humanized identifier.
   *   "labels": { "es": { "title": "Contactos", "singular": "Contacto",
   *                       "fields": { "name": "Nombre" }, "enum": { "status": { "active": "Activo" } } } }
   */
  readonly labels?: Partial<Record<'es' | 'en', ModelLabels>>;
}

export interface ModelLabels {
  /** The module's title (plural): «Contactos». */
  readonly title?: string;
  /** One record: «Contacto». */
  readonly singular?: string;
  /** Per field (belongs_to keys too: `"customer_id"`). */
  readonly fields?: Readonly<Record<string, string>>;
  /** Per enum field, per value. */
  readonly enum?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface AppSpec {
  readonly $schema?: string;
  /** kebab-case; becomes the package name. */
  readonly app: string;
  readonly framework?: string; // semver range of @solobrand/* the spec was written for
  readonly locales?: readonly ('es' | 'en')[];
  /**
   * Which rule pluralizes model names into tables and resources (P24-135). `"en"`: English, as
   * identifiers are (`Contact` → `contacts`), whatever the locales. Absent or `"locale"`: the first
   * locale's rule, as before (`Contact` → `contactes` in an `es` app) — kept so that existing apps'
   * tables never move; `sb new` writes `"en"`. A model's `plural` still wins.
   */
  readonly naming?: 'en' | 'locale';
  /**
   * The app's currencies (ISO 4217): `base`, what it stores and charges in; `display`, the others
   * it also shows prices in (converted for display only). The daily cron keeps their rates.
   */
  readonly currency?: { readonly base: string; readonly display?: readonly string[] };
  readonly auth?: {
    readonly sessions?: boolean;
    readonly api_tokens?: false | { readonly scopes: readonly string[] };
    readonly verify_email?: boolean;
    readonly registration?: 'open' | 'invite' | 'closed';
  };
  /**
   * What the app opens to anyone on purpose (P24-180): hand routes (`"GET /api/health"`, the path as
   * its routes file writes it with that file's group prefixes) and FormRequests whose `authorize`
   * returns true. With `sb verify --strict` (SoloBrand's push check) nothing else may be open.
   */
  readonly public?: { readonly routes?: readonly string[]; readonly requests?: readonly string[] };
  /** PascalCase singular names. */
  readonly models: Readonly<Record<string, ModelSpec>>;
  /**
   * What the app does that is not CRUD (M6, CONTRACT-CHANGES A2): `"bookings.confirm_booking": {…}`,
   * the declaration of @solobrand/actions (who, risk, undo, credits, surfaces, optional route). The
   * CRUD of every model is an action already and is not repeated here.
   */
  readonly actions?: Readonly<Record<string, ActionSpec>>;
  /**
   * Write routes that are not actions on purpose, each with its reason (M8): a provider's webhook.
   * `"POST /api/webhooks/stripe": "Stripe calls it, signed"`. Everything else that writes is an action.
   */
  readonly actions_exempt?: Readonly<Record<string, string>>;
  /**
   * The app's bucket (0.2.9): `public` lists the key prefixes served to anyone (`site/`,
   * `variants/media/`); `servePublic` answers 404 for any other key. `sb new` starts with none.
   */
  readonly storage?: { readonly public: readonly string[] };
}

// ── What the generator produces ────────────────────────────────────────

/**
 * generated: regenerated every time; huecos preserved.
 * once: written only if missing (app config, the README); after that it is the client's.
 */
export type FileKind = 'generated' | 'once';

export interface GeneratedFile {
  readonly path: string; // POSIX, relative to the app root
  readonly contents: string;
  readonly kind: FileKind;
  /** Generator that wrote it (`model`, `migration`, `request`, `policy`, `routes`, `test`, `react`…). */
  readonly generator: string;
}

export interface PieceGenerator {
  readonly name: string;
  generate(app: AppSpec, model: { name: string; spec: ModelSpec } | null): GeneratedFile[];
}

/**
 * A manifest entry's kind: what the generator writes (`generated`, `once`), or `adopted`: a generated
 * file the app took over by editing it outside its huecos (ownership@1, P24-180).
 */
export type ManifestKind = FileKind | 'adopted';

export interface ManifestEntry {
  readonly hash: string; // sha256 of contents with huecos emptied (adopted: of the framework's last text)
  readonly kind: ManifestKind;
  readonly generator: string;
  readonly huecos: readonly string[];
  /** Adopted only: sha256 (LF) of the framework's last text, kept in `.solobrand/base/<path>`. */
  readonly base?: string;
}

export interface Manifest {
  readonly version: 1;
  readonly framework: string; // the @solobrand/generator version that wrote it
  readonly spec: string; // sha256 of app.json
  readonly files: Readonly<Record<string, ManifestEntry>>;
}

export const MANIFEST_PATH = '.solobrand/manifest.json';

// ── Checks ─────────────────────────────────────────────────────────────

export type FindingKind =
  | 'edited_outside_hueco' // guard
  | 'missing_file' // verify
  | 'stale' // verify: app.json changed, not regenerated
  | 'unknown_hueco'
  | 'hand_rolled_without_mark' // audit: a route/request/policy not in the manifest and not `// @a-mano`
  | 'spanish_identifier' // verify: a table, column or index name of the final schema carries a Spanish word
  | 'schema_unverifiable' // verify (advisory): a migration drops tables through an expression the replay cannot follow
  | 'page_unprotected' // verify (advisory): HTML served from env.ASSETS by the Worker without createPageSecurity
  | 'page_inline_styles' // verify (advisory): a page policy allows inline styles (inlineStyles: true)
  | 'outbox_unlimited' // verify (advisory): the CRM outbox keeps people's data for ever (outboxMaxAgeDays: null)
  | 'action_without_scope' // verify (advisory, P26-22-F2): actions no assistant can see, because they declare no scope
  | 'key_route_unscoped' // verify (P26-22-F2, SB·6): a hand route takes ANY key: `auth:token` with no `scope:<x>`
  | 'route_unauthenticated' // verify (P24-180): a route outside `auth` that app.json does not declare public
  | 'request_unauthorized' // verify (P24-180): a FormRequest of a non-public action whose authorize returns true
  | 'mass_assignment' // verify (P24-180): raw input written without pick(…fillable), or a fillable with the owner column
  | 'policy_permissive' // verify (P24-180): an owned model's show/update/destroy ability that does not check the owner
  | 'fk_unscoped' // verify (P24-180): a key to an owned model validated without ownedBy(…)
  | 'query_unscoped' // verify (P24-180): an owned model listed, written or inserted outside the owner's rows
  | 'security_tests_missing' // verify (P24-180): an adopted test file lost a generated security test
  | 'manifest_mismatch' // verify (P24-180): the manifest says something the generation does not (a kind, an adopted file's base)
  | 'merge_pending' // verify (P24-180): an adopted file's merge with the framework's change waits in .solobrand/merges
  | 'semantic_unchecked' // verify (advisory): the semantic checks could not run (no typescript)
  | 'write_route_not_action' // verify --strict (M8): a route that writes is not an action, not exempt in app.json, not in the baseline
  | 'storage_exposed' // verify --strict (0.2.9): the bucket served without app.json `storage.public`, used directly, or streamed raw
  | 'spec_invalid';

export interface Finding {
  readonly kind: FindingKind;
  readonly path: string;
  readonly line?: number;
  readonly message: string;
  /** Reported, but it does not fail the command (what a check could not judge, never a defect it found). */
  readonly advisory?: true;
}

export interface GenerateOptions {
  readonly root: string;
  /** Write nothing; return what would change. */
  readonly dryRun?: boolean;
}

export interface GenerateReport {
  readonly written: readonly string[];
  readonly unchanged: readonly string[];
  readonly skipped: readonly string[]; // `once` files that already exist
}

/** File access is a port so the generator runs in Node (CLI, MCP) and in tests. */
export interface FileSystem {
  read(path: string): Promise<string | null>;
  write(path: string, contents: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  /** Deletes a file if it exists (a merge a later run resolved). Optional: without it the file stays. */
  remove?(path: string): Promise<void>;
}
