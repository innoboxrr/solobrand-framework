/**
 * @solobrand/actions — public contracts (CONTRACT-CHANGES.md A1, design docs/propuestas/apps-nacen-con-mcp.md).
 *
 * The action is the unit of an app: everything that reads or changes the app's data is ONE declared
 * action (who may, how risky, how it is undone, what it spends, where it may be called from), and
 * every way of calling it — the screen, the app's own MCP, SoloBrand, the app's flows — goes through
 * the same runner with the same gates, in this order:
 *
 *   1 exists (and its plugin is on)   → unknown_action
 *   2 surface allowed                 → surface_off
 *   3 principal authenticated         → unauthenticated
 *   4 the credential's scope          → key_scope
 *   5 the record, filtered by owner   → not_found (never says whether it exists)
 *   6 permission                      → forbidden
 *   7 input valid                     → invalid_input
 *   9 idempotency key                 → the stored result (idempotency_conflict when the input differs);
 *                                       looked up before 8, so a retry of a confirmed call needs no new yes
 *   8 risk: `confirm` needs the yes   → needs_confirmation / confirmation_invalid
 *     asked with a key: a person's approval on the app's screen, never the key's own (approval.ts)
 *     credits (end users)             → credit_cap_missing / credit_cap_reached
 *  10 handle → output checked → audit
 *
 * Runs in Workers: no `fs`, `Buffer` or `process`; WebCrypto only.
 */
import type { RuleSet, Validator } from '@solobrand/validation';
import type { ActionCookieOptions, QueuedCookie } from './binary.js';

export type ActionLocale = 'es' | 'en';

export interface Localized {
  readonly es: string;
  readonly en: string;
}

/** A field, the same syntax as `app.json` → `fields`: `"string|max:200|nullable"`. The token `secret` redacts it everywhere it is kept. */
export type ActionFieldSpec = string;

export type ActionKind = 'read' | 'change';

/** `safe`; `review` (a preview can be shown first); `confirm` (a human yes, always: money and irreversible). */
export type ActionRisk = 'safe' | 'review' | 'confirm';

/** The ceiling of what may run it without a person: the app's owner can only lower it. */
export type ActionAutonomy = 'manual' | 'assisted' | 'auto';

/** Where it may be called from. `ui`: the app's screens (a person pressing a button). */
export type ActionSurface = 'ui' | 'mcp' | 'assistant' | 'solobrand' | 'flow';

/** `none`: runs in the Worker. `metered`/`fixed`: calls SoloBrand services, paid in credits by the app's workspace. */
export type ActionCredits = 'none' | 'metered' | 'fixed';

/**
 * Who may run it. CLOSED by default: what is not granted is denied. Every condition declared must hold.
 * - `user`: a signed-in team member (then the action's `authorize` decides, e.g. the generated policy).
 * - `owner`: the record must be the caller's (the runner only sees what `load` returns: filter there).
 * - `permission`: a team permission (`team` 1.1, or one of the plugin's `permissions`).
 * - `scope`: the API token scope a key needs (`auth.api_tokens.scopes`). A key without it is refused.
 * - `public`: anyone, signed in or not. `buyer`: the app's buyers; alone (with or
 *   without a `scope`), only them: a team member needs `user` or `permission` beside it.
 */
export interface ActionWho {
  /** Any signed-in member of the app's team; the action's own `authorize` narrows it (the generated CRUD's policy). */
  readonly user?: boolean;
  readonly owner?: boolean;
  readonly permission?: string;
  readonly scope?: string;
  readonly public?: boolean;
  readonly buyer?: boolean;
}

/** An action as `app.json` → `actions` or `plugin.json` → `actions` writes it (the id is its key). */
export interface ActionSpec {
  readonly label: Localized;
  readonly description?: Localized;
  /** Default: `read` when `route` is a GET, else `change`. */
  readonly kind?: ActionKind;
  /** The model of the one row it works on (input `id`): loaded, filtered by its owner, before validating. */
  readonly record?: string;
  readonly input?: Readonly<Record<string, ActionFieldSpec>>;
  readonly output?: Readonly<Record<string, ActionFieldSpec>>;
  readonly who: ActionWho;
  readonly risk: ActionRisk;
  /** Default: `auto` for reads, `assisted` for changes, `manual` for `confirm`. */
  readonly autonomy?: ActionAutonomy;
  /** The action that undoes it, `nothing` (reads) or `irreversible` (then `risk: confirm`). */
  readonly undone_by: string;
  readonly credits?: ActionCredits;
  /** SoloBrand services it calls (`ai.search`…): required when `credits` is not `none`. */
  readonly services?: readonly string[];
  /** Default: every surface. */
  readonly surfaces?: readonly ActionSurface[];
  /** `"POST /api/bookings/:id/confirm"`: the screen route the generator writes for it. */
  readonly route?: string;
  /** The CRM event emitted after it succeeds. */
  readonly events?: string;
  /** Money moves: forces `risk: confirm`. */
  readonly money?: boolean;
  /** The HTTP status of a success on its screen route (default 200; 201 when it creates something; 204, no body). */
  readonly status?: ActionSuccessStatus;
  /**
   * The app's named middleware its screen route also runs (a limit per IP, `public-form`): only on the
   * screen; the route stays signed-in unless the action is public. The app's MCP and door A have their own.
   */
  readonly middleware?: readonly string[];
  /** Its screen route's body cap in bytes, when it takes more than the kernel's (an imported template). Up to 64 MiB. */
  readonly body_limit?: number;
  /**
   * The cookies its code may set with `call.cookie()` (P26-22-P6): only on its screen route, always
   * `HttpOnly; Secure; SameSite=Lax; Path=/`; ignored everywhere else. Never a framework cookie.
   */
  readonly cookies?: readonly string[];
  /**
   * Its body is a file (P26-22-P6): its one `binary` input field. Only `surfaces: ["ui"]`; the type is
   * checked by the bytes against `types`, and the read stops past `max_bytes`. Its other fields come
   * in the query string (so none may be `secret`).
   */
  readonly binary?: ActionBinary;
  /**
   * A guest may spend the owner's credits through it (P24-331, public-credits.ts). Only a plugin's own
   * public read with a `limit:` of its own, only on the screen; born off, the owner turns it on.
   */
  readonly public_credits?: ActionPublicCredits;
  /**
   * What a person approves on the app's screen before a key runs it (approval.ts). Without it, every change
   * waits. `none`: its developer looked, and it runs by itself; never for money, `risk: confirm`, what is irreversible or what deletes. `generates`: all it does
   * is make a proposal with AI within the owner's cap; with a key it takes its two steps and waits for nobody.
   */
  readonly approval?: ActionApproval;
}

/** What an action does that a person approves when a key asks for it, or `none`. */
export type ActionApproval = 'none' | 'generates' | 'delete' | 'publish' | 'write' | 'purchase' | 'money' | 'access';

/** Why a call waits for a person: what the action does, that it cannot be undone, or that nobody has said. */
export type ApprovalReason = Exclude<ActionApproval, 'none' | 'generates'> | 'irreversible' | 'unclassified';

/** Whole credits: the most it spends per UTC day, and what one run holds before it asks SoloBrand. */
export interface ActionPublicCredits {
  readonly daily: number;
  readonly per_run: number;
}

/** A binary action's file: the types it takes (BINARY_TYPES) and its cap in bytes (up to 16 MiB). */
export interface ActionBinary {
  readonly types: readonly string[];
  readonly max_bytes: number;
}

/** What a screen route answers when the action succeeds. */
export type ActionSuccessStatus = 200 | 201 | 202 | 204;

/** An action after its defaults are applied: what the runner, the catalog and the adapters read. */
export interface ActionDeclaration {
  /** `<module>.<verb>_<noun>`, snake_case, English. Never changes. */
  readonly id: string;
  readonly label: Localized;
  readonly description: Localized | null;
  readonly kind: ActionKind;
  readonly record: string | null;
  readonly input: Readonly<Record<string, ActionFieldSpec>>;
  readonly output: Readonly<Record<string, ActionFieldSpec>> | null;
  readonly who: ActionWho;
  readonly risk: ActionRisk;
  readonly autonomy: ActionAutonomy;
  readonly undone_by: string;
  readonly credits: ActionCredits;
  readonly services: readonly string[];
  readonly surfaces: readonly ActionSurface[];
  readonly route: string | null;
  readonly events: string | null;
  readonly money: boolean;
  readonly status: ActionSuccessStatus;
  readonly middleware: readonly string[];
  readonly body_limit: number | null;
  readonly cookies: readonly string[];
  readonly binary: ActionBinary | null;
  readonly public_credits: ActionPublicCredits | null;
  /** null: nobody said; it is read from the rest of the declaration. */
  readonly approval: ActionApproval | null;
  /** The plugin that declares it, or null for the app's own. */
  readonly plugin: string | null;
}

/** A problem with a declaration: a translation key (messages.ts) and the path it is about. */
export interface ActionProblem {
  /** `bookings.confirm_booking.risk`, or the action id alone. */
  readonly path: string;
  readonly key: string;
  readonly params: Readonly<Record<string, string | number>>;
}

// ── Who calls ──────────────────────────────────────────────────────────

/** How the call reached the app: from itself, or signed by SoloBrand on behalf of a person of the workspace. */
export type ActionVia =
  | {
      readonly kind: 'app';
      /** The key that asks (`token:12`, `oauth:3`), when it is one: an approval is that key's alone, and the audit names it. */
      readonly key?: string;
      /** Only in the audit: the approval this run used, or that was decided. */
      readonly approval?: { readonly id: string; readonly by?: string; readonly key?: string };
    }
  | {
      readonly kind: 'solobrand';
      readonly actor: { readonly email: string; readonly role: string };
      /** The signed call's `id` (actions@1, M10): both audits, SoloBrand's and the app's, name the same call. */
      readonly call?: string;
    };

export interface ActionPrincipal {
  readonly kind: 'user' | 'buyer' | 'guest';
  /** The user's or buyer's id; null for a guest. */
  readonly id: number | null;
  /**
   * What the credential may do. `'*'`: a session on the app's screen (everything the person can).
   * A key (API token, the MCP connection): its scopes — what the person can is not what the key can.
   */
  readonly scopes: readonly string[] | '*';
  readonly via: ActionVia;
}

/** What an action's code receives besides its input. `C` is the app's own context (an `HttpContext`). */
export interface ActionCall<C = unknown> {
  readonly action: ActionDeclaration;
  readonly principal: ActionPrincipal;
  readonly surface: ActionSurface;
  readonly locale: ActionLocale;
  readonly context: C;
  /**
   * Sets a cookie the action declares (`cookies`), on its screen route only; elsewhere it does
   * nothing. Throws for an undeclared name, a value that is not a cookie-octet string of up to 256
   * characters, or a `maxAge` past 30 days. Never kept in the audit nor the idempotency store.
   */
  cookie(name: string, value: string, options?: ActionCookieOptions): void;
  /** In `handle` of an action with `public_credits`: what its `paid()` answered, or why there is nothing. */
  readonly paid?: PaidAnswer;
}

/**
 * The paid half of a public action. `data` is null unless `answered` or `remembered` (the same question,
 * already answered: not charged). `off`: the owner has not turned it on. `capped`: today's cap was reached.
 */
export interface PaidAnswer {
  readonly status: 'answered' | 'remembered' | 'off' | 'capped' | 'unavailable';
  readonly data: unknown;
}

export type ActionInput = Readonly<Record<string, unknown>>;

/** The code of an action. Only `handle` is required; the record actions need `load`. */
export interface ActionHandler<C = unknown, R = unknown> {
  /** Gate 5: the row `id` names, ALREADY filtered by its owner when `who.owner`. null → `not_found`. */
  load?(call: ActionCall<C>, id: string | number): R | null | Promise<R | null>;
  /** Gate 6, beyond `who`: false → `forbidden`. */
  authorize?(call: ActionCall<C>, record: R | null): boolean | Promise<boolean>;
  /**
   * Gate 7: the rules (default: derived from the declaration's `input`). `null`: the handler
   * validates its own input (a FormRequest does, with the app's lookup); the runner then passes only
   * the declared keys, untouched.
   */
  rules?(call: ActionCall<C>, record: R | null): RuleSet | null | Promise<RuleSet | null>;
  /** What it would do, changing nothing. Default: the validated input. */
  preview?(call: ActionCall<C>, input: ActionInput, record: R | null): unknown;
  /**
   * With `public_credits`, required, and the only place where the action may call SoloBrand (once). It runs
   * only if the owner turned it on and the credits fit; what it returns, JSON, reaches `handle` in `call.paid`.
   */
  paid?(call: ActionCall<C>, input: ActionInput): unknown;
  handle(call: ActionCall<C>, input: ActionInput, record: R | null): unknown;
  /** What undoing it needs (kept in the audit as `previous`). */
  previous?(call: ActionCall<C>, input: ActionInput, record: R | null): unknown;
}

export interface RegisteredAction<C = unknown> {
  readonly declaration: ActionDeclaration;
  // The record type is the action's own business: the runner only passes it along.
  readonly handler: ActionHandler<C, unknown>;
}

// ── The answer ─────────────────────────────────────────────────────────

export type ActionErrorCode =
  | 'unknown_action'
  | 'surface_off'
  | 'unauthenticated'
  | 'key_scope'
  | 'not_found'
  | 'forbidden'
  | 'invalid_input'
  | 'needs_confirmation'
  | 'confirmation_invalid'
  | 'idempotency_conflict'
  | 'credit_cap_missing'
  | 'credit_cap_reached'
  | 'conflict'
  | 'rate_limited'
  | 'unavailable'
  | 'output_invalid'
  | 'failed';

export interface ActionError {
  readonly code: ActionErrorCode;
  /** In the call's locale. Never the internal message of what `handle` threw. */
  readonly message: string;
  /** invalid_input: field → messages. */
  readonly fields?: Readonly<Record<string, readonly string[]>>;
}

/** The canonical envelope, the same for every surface. */
export interface ActionResult<T = unknown> {
  readonly ok: boolean;
  readonly status: number;
  readonly data?: T;
  readonly error?: ActionError;
  /** needs_confirmation, or a `preview: true` call. */
  readonly preview?: unknown;
  /** needs_confirmation: send it back with `confirm: true` (single use, bound to the caller and the input). */
  readonly confirmation_id?: string;
  /** needs_confirmation asked with a key: whether a person has already approved it on the app's screen. */
  readonly approval?: 'pending' | 'approved';
  /** A stored answer replayed for a repeated idempotency key. */
  readonly replayed?: true;
}

export interface RunOptions<C = unknown> {
  readonly principal: ActionPrincipal;
  readonly surface: ActionSurface;
  readonly context: C;
  readonly locale?: ActionLocale;
  /** Only show what it would do (gates 1–7 still apply). */
  readonly preview?: boolean;
  /** The human yes for a `confirm` action, with the id the first call returned. */
  readonly confirm?: boolean;
  readonly confirmation_id?: string;
  readonly idempotency_key?: string;
  /** Only the screen adapter passes it (surface `ui`): where `call.cookie()` lands. */
  readonly cookies?: (cookie: QueuedCookie) => void;
}

export interface ActionRunner<C = unknown> {
  run(id: string, input: unknown, options: RunOptions<C>): Promise<ActionResult>;
  /** The declarations this principal could call on this surface (what an MCP `tools/list` shows). */
  available(options: Pick<RunOptions<C>, 'principal' | 'surface' | 'context'>): Promise<readonly ActionDeclaration[]>;
  /** Every declaration, for the catalog. */
  readonly declarations: readonly ActionDeclaration[];
}

// ── Ports (D1 implementations: M3; credits: M4) ────────────────────────

/** Binds a confirmation to who asked and to exactly what was asked. */
export interface ConfirmationBinding {
  readonly action: string;
  /** `user:12`, `buyer:3`… */
  readonly principal: string;
  /** SHA-256 of the canonical validated input (and the record id). */
  readonly fingerprint: string;
}

export interface ConfirmationStore {
  /** A fresh, unguessable id, valid until `expiresAt`. */
  issue(binding: ConfirmationBinding, expiresAt: Date): Promise<string>;
  /** True ONCE, for a live id issued for this same binding; it is spent either way. */
  consume(id: string, binding: ConfirmationBinding, now: Date): Promise<boolean>;
}

/** Binds an approval to who asked, with which key, and to exactly what was asked and shown. */
export interface ApprovalBinding extends ConfirmationBinding {
  /** `ActionVia.key`; empty when the call names none. */
  readonly key: string;
}

export interface ApprovalRequest extends ApprovalBinding {
  readonly reason: ApprovalReason;
  readonly record: string | null;
  /** What the person is shown: redacted, whole. */
  readonly input: unknown;
  readonly preview: unknown;
}

export interface PendingApproval extends ApprovalRequest {
  readonly id: string;
  readonly askedAt: Date;
  readonly expiresAt: Date;
}

/**
 * What a key asked for and a person decides. `ask` and `redeem` are the runner's; the rest is the
 * screen's, which must only call it for the person of a session: no key ever approves.
 */
export interface ApprovalStore {
  /** Leaves it ready for the person. The same request again is the same id. */
  ask(request: ApprovalRequest, now: Date): Promise<{ readonly id: string; readonly state: 'pending' | 'approved' } | 'too_many' | 'too_large'>;
  /** `approved` ONCE, for a live approval of this same binding. */
  redeem(id: string, binding: ApprovalBinding, now: Date): Promise<{ readonly state: 'approved'; readonly by: string } | { readonly state: 'pending' | 'declined' | 'invalid' }>;
  /** What waits for this person's decision, newest first. */
  pending(principal: string, now: Date): Promise<readonly PendingApproval[]>;
  /** One of theirs that still waits, or null. */
  find(id: string, principal: string, now: Date): Promise<PendingApproval | null>;
  /** The person's answer: true for the one call that decided it. */
  decide(id: string, principal: string, approve: boolean, now: Date): Promise<boolean>;
}

export interface IdempotencyEntry {
  readonly fingerprint: string;
  /** null: a call with this key is running right now (reserved, not finished). */
  readonly result: ActionResult | null;
}

export interface IdempotencyStore {
  get(action: string, principal: string, key: string): Promise<IdempotencyEntry | null>;
  /**
   * Claims the key right before running: true for exactly ONE of several simultaneous callers (an
   * atomic put-if-absent). Without it two simultaneous calls with one key may both run.
   */
  reserve?(action: string, principal: string, key: string, fingerprint: string, now: Date): Promise<boolean>;
  /** Keeps the answer of a successful run (filling the reservation). */
  put(action: string, principal: string, key: string, entry: IdempotencyEntry & { readonly result: ActionResult }, now: Date): Promise<void>;
  /** Frees the reservation of a run that did not succeed, so that a retry can run. */
  release?(action: string, principal: string, key: string): Promise<void>;
}

export interface ActionAuditEntry {
  readonly action: string;
  readonly principal: string;
  readonly surface: ActionSurface;
  readonly via: ActionVia;
  /** Redacted (secret fields and secret-looking keys). */
  readonly input: unknown;
  readonly output: unknown;
  readonly status: number;
  /** `approved`, `declined`: a person's answer to what a key asked for (nothing ran). */
  readonly code: ActionErrorCode | 'ok' | 'approved' | 'declined';
  /** What undoing it needs, redacted. */
  readonly previous: unknown;
  readonly at: Date;
}

export interface AuditSink {
  record(entry: ActionAuditEntry): Promise<void>;
}

/** What a hold took from today's cap, to give it back if the run does not succeed. */
export interface CreditHold {
  readonly amount: number;
  /** The UTC day it was taken from (`2026-12-21`). */
  readonly day: string;
}

export type CreditVerdict = { readonly ok: true; readonly held: CreditHold } | { readonly ok: false; readonly code: 'credit_cap_missing' | 'credit_cap_reached' };

/**
 * The daily credit cap per principal for what end users spend (M4, design §6). The hold is atomic:
 * two simultaneous calls cannot both pass the cap.
 */
export interface CreditGate {
  /** Whether a cap applies to this action at all: without one it is off and not listed. */
  configured(action: ActionDeclaration): Promise<boolean>;
  /** Before running: takes this call's credits from the principal's cap for today, or refuses. */
  hold(call: ActionCall<unknown>): Promise<CreditVerdict>;
  /** The run did not succeed: the hold goes back. */
  release(call: ActionCall<unknown>, held: CreditHold): Promise<void>;
}

/** Decides whether the paid half of a public action runs (P24-331). Never throws: without credits there is no answer. */
export interface PublicCreditGate<C = unknown> {
  /** From here on, the request's SoloBrand client spends nothing outside `answer`. */
  seal(call: ActionCall<C>): void;
  answer(call: ActionCall<C>, input: ActionInput, paid: () => Promise<unknown>): Promise<PaidAnswer>;
}

export interface ActionRunnerOptions<C = unknown> {
  readonly actions: readonly RegisteredAction<C>[];
  readonly validator?: Validator;
  /**
   * Gate 1: whether the plugin that declares it is on. Without it, only the app's own actions exist.
   * Decide by `declaration.plugin` alone: `available()` asks once per plugin and gives the answer to
   * all its actions. What depends on the action itself belongs to its `who` or its `authorize`.
   */
  active?(declaration: ActionDeclaration, context: C): boolean | Promise<boolean>;
  /** Gate 6: whether the principal holds a team permission. Without it, no permission is held. */
  can?(principal: ActionPrincipal, permission: string, context: C): boolean | Promise<boolean>;
  readonly confirmations?: ConfirmationStore;
  /** Without it, what waits for a person does not run with a key. */
  readonly approvals?: ApprovalStore;
  readonly idempotency?: IdempotencyStore;
  readonly audit?: AuditSink;
  readonly credits?: CreditGate;
  /** Without it, an action with `public_credits` does not run. */
  readonly publicCredits?: PublicCreditGate<C>;
  /**
   * Translates a message key (the app's translator: a plugin's `orders.errors.*`, the app's own). A key it
   * does not know (it answers the key back) falls back to this package's and validation's messages.
   */
  translate?(locale: ActionLocale, key: string, params?: Readonly<Record<string, string | number>>): string;
  /** Default: the system clock. */
  now?(): Date;
  /**
   * Emits the declaration's CRM event after a run that succeeded (never fails the action: a thrown
   * error goes to `onError`). The FormRequest-backed CRUD emits its own and leaves `events` unset.
   */
  emit?(call: ActionCall<C>, event: string, data: unknown): Promise<void>;
  /** What `handle` threw that is not an AppError (log it; it never reaches the caller). */
  onError?(error: unknown, action: string): void;
  /** How long a confirmation lives (default 10 minutes). */
  readonly confirmationTtlSeconds?: number;
}
