/**
 * The ActionRunner: one per app, every surface goes through it (see contracts.ts for the gates).
 * Nothing it answers carries what `handle` threw unless it was an AppError (its key, translated);
 * anything else is `failed` and goes to `onError`.
 */
import { AppError, createTranslator, type Translator } from '@solobrand/core';
import { createValidator, messages as validationMessages, parseMessageKey, type RuleSet } from '@solobrand/validation';
import type {
  ActionAuditEntry,
  CreditHold,
  IdempotencyEntry,
  ActionCall,
  ActionDeclaration,
  ActionErrorCode,
  ActionInput,
  ActionLocale,
  ActionPrincipal,
  ActionResult,
  ActionRunner,
  ActionRunnerOptions,
  ApprovalBinding,
  ApprovalReason,
  ConfirmationBinding,
  RegisteredAction,
  RunOptions,
} from './contracts.js';
import { approvalReason } from './approval.js';
import { parseActionFields, rulesOf } from './fields.js';
import { actionsMessages } from './messages.js';
import { canonicalJson, redact, secretFieldsOf, sha256Hex } from './redact.js';
import { ActionFile, checkCookie } from './binary.js';
import { binaryFieldsOf } from './declaration.js';

/** A copy without these keys (own enumerable properties only). */
function omit(value: Readonly<Record<string, unknown>>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (!keys.includes(k)) Object.defineProperty(out, k, { value: v, enumerable: true });
  return out;
}

/** A copy with these entries added. */
function withEntries(value: Readonly<Record<string, unknown>>, extra: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out = omit(value, []);
  for (const [k, v] of Object.entries(extra)) Object.defineProperty(out, k, { value: v, enumerable: true });
  return out;
}

/** A declaration's input without its binary fields (the validator never sees a file). */
function withoutFiles(input: Readonly<Record<string, string>>): Record<string, string> {
  const files = binaryFieldsOf(input);
  return Object.fromEntries(Object.entries(input).filter(([k]) => !files.includes(k)));
}

/** Whitespace of any kind is a space; control, zero-width and bidi characters are dropped (an emoji keeps its joiner). */
const plainText = (text: string): string => text.replace(/\s+/g, ' ').replace(/(?!\u200D)[\p{Cc}\p{Cf}]/gu, '').trim();

export const ACTION_STATUS: Readonly<Record<ActionErrorCode, number>> = {
  unknown_action: 404,
  surface_off: 403,
  unauthenticated: 401,
  key_scope: 403,
  not_found: 404,
  forbidden: 403,
  invalid_input: 422,
  needs_confirmation: 409,
  confirmation_invalid: 409,
  idempotency_conflict: 409,
  credit_cap_missing: 403,
  credit_cap_reached: 429,
  conflict: 409,
  rate_limited: 429,
  unavailable: 503,
  output_invalid: 500,
  failed: 500,
};

/**
 * Surfaces where spending credits needs a daily cap per principal: the app's end users (`mcp`,
 * `assistant`, `flow`) and door A (`solobrand`, M10), where a model in SoloBrand's orb or a flow
 * could otherwise spend the workspace's credits in a loop. No cap there ⇒ off.
 */
const CAPPED_SURFACES = new Set(['mcp', 'assistant', 'flow', 'solobrand']);

/**
 * Whether this call's credits are capped per principal and day: every call on the capped surfaces
 * (door A included, per person of the workspace), and a buyer's or guest's anywhere — the screen too
 * (SB·6b: a buyer pressing a button in the app spends the owner's credits just the same). Only the
 * app's own team on its screen spends uncapped.
 */
const capped = (decl: ActionDeclaration, surface: string, principal: ActionPrincipal): boolean => decl.credits !== 'none' && decl.public_credits === null && (CAPPED_SURFACES.has(surface) || principal.kind !== 'user');
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const RECORD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_CONFIRMATION_TTL = 600;

/** `user:12`, `buyer:3`, `guest`; a call SoloBrand signed adds its actor, so a confirmation never crosses people. */
export function principalKey(p: ActionPrincipal): string {
  const who = p.kind === 'guest' || p.id === null ? 'guest' : `${p.kind}:${p.id}`;
  return p.via.kind === 'solobrand' ? `${who}|solobrand:${p.via.actor.email.toLowerCase()}` : who;
}

const APP_ERROR_CODES: Readonly<Record<string, ActionErrorCode>> = {
  unauthenticated: 'unauthenticated',
  forbidden: 'forbidden',
  not_found: 'not_found',
  validation_failed: 'invalid_input',
  conflict: 'conflict',
  invalid_state: 'conflict',
  rate_limited: 'rate_limited',
  unavailable: 'unavailable',
};

export function createActionRunner<C = unknown>(options: ActionRunnerOptions<C>): ActionRunner<C> {
  const validator = options.validator ?? createValidator();
  const registry = new Map<string, RegisteredAction<C>>();
  for (const a of options.actions) {
    if (registry.has(a.declaration.id)) throw new Error(`@solobrand/actions: "${a.declaration.id}" is registered twice`);
    registry.set(a.declaration.id, a);
  }
  const declarations = Object.freeze([...registry.values()].map((a) => a.declaration));
  const now = (): Date => (options.now ? options.now() : new Date());
  const ttl = options.confirmationTtlSeconds ?? DEFAULT_CONFIRMATION_TTL;

  const translators = new Map<ActionLocale, Translator>();
  function t(locale: ActionLocale, key: string, params?: Readonly<Record<string, string | number>>): string {
    if (options.translate) {
      const own = options.translate(locale, key, params);
      if (own !== key) return own;
    }
    let tr = translators.get(locale);
    if (tr === undefined) {
      tr = createTranslator(locale, { en: { ...validationMessages.en, ...actionsMessages.en }, es: { ...validationMessages.es, ...actionsMessages.es } });
      translators.set(locale, tr);
    }
    return tr.t(key, params);
  }

  function fail(locale: ActionLocale, code: ActionErrorCode, extra: { fields?: Readonly<Record<string, readonly string[]>>; messageKey?: string; params?: Readonly<Record<string, string | number>> } = {}): ActionResult {
    const message = t(locale, extra.messageKey ?? `actions.error.${code}`, extra.params);
    return { ok: false, status: ACTION_STATUS[code], error: { code, message, ...(extra.fields ? { fields: extra.fields } : {}) } };
  }

  function translateFields(locale: ActionLocale, errors: Readonly<Record<string, readonly string[]>>): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [field, list] of Object.entries(errors)) {
      Object.defineProperty(out, field, {
        value: list.map((entry) => {
          const { key, params } = parseMessageKey(entry);
          // Like the kernel's renderer: the field is the message's `attribute` unless the entry names one.
          return t(locale, key, { attribute: field, ...params });
        }),
        enumerable: true,
      });
    }
    return out;
  }

  /** What `load`, `authorize` or `handle` threw, as an envelope. */
  function thrown(locale: ActionLocale, error: unknown, action: string): ActionResult {
    if (error instanceof AppError) {
      const code = APP_ERROR_CODES[error.code];
      if (code === 'invalid_input') return fail(locale, code, error.errors ? { fields: translateFields(locale, error.errors) } : {});
      // Who-may and does-it-exist answers are always the generic text: a model's own «not found»
      // next to the gate's would tell someone else's row from a missing one. Only a state the
      // caller can act on (conflict, rate limit, unavailable) keeps the app's own message.
      const ownText = (code === 'conflict' || code === 'rate_limited' || code === 'unavailable') && !error.messageKey.startsWith('errors.');
      // A state the caller can act on keeps its per-field detail too (a 409 «not enough stock» on `v:3`), translated.
      if (code !== undefined) return fail(locale, code, ownText ? { messageKey: error.messageKey, ...(error.params ? { params: error.params } : {}), ...(error.errors ? { fields: translateFields(locale, error.errors) } : {}) } : {});
    }
    options.onError?.(error, action);
    return fail(locale, 'failed');
  }

  async function permitted(decl: ActionDeclaration, principal: ActionPrincipal, context: C): Promise<ActionErrorCode | null> {
    const who = decl.who;
    // Gate 3: who is calling at all.
    if (who.public !== true) {
      if (principal.kind === 'guest') return 'unauthenticated';
      if (principal.kind === 'buyer' && who.buyer !== true) return 'forbidden';
      // A scope is what a key needs, not who may: on an action for buyers it never lets a user in
      // (their id would be read as a buyer's).
      if (principal.kind === 'user' && who.user !== true && who.owner !== true && who.permission === undefined && (who.scope === undefined || who.buyer === true)) return 'forbidden';
    }
    // Gate 4: what the credential (not the person) may do. A key needs the action's scope; fail closed.
    if (principal.scopes !== '*' && who.public !== true) {
      if (who.scope === undefined || !principal.scopes.includes(who.scope)) return 'key_scope';
    }
    // Gate 6 (the part that needs no record): the team permission.
    if (who.permission !== undefined && who.public !== true && principal.kind === 'user') {
      if (!options.can || !(await options.can(principal, who.permission, context))) return 'forbidden';
    }
    return null;
  }

  function surfaceOpen(decl: ActionDeclaration, opts: Pick<RunOptions<C>, 'surface' | 'principal'>): boolean {
    if (!decl.surfaces.includes(opts.surface)) return false;
    // A guest's spending is the screen's alone, whatever a hand-made declaration lists.
    if (decl.public_credits !== null && opts.surface !== 'ui') return false;
    // Only a call SoloBrand signed is the `solobrand` surface, and such a call is nothing else.
    if ((opts.surface === 'solobrand') !== (opts.principal.via.kind === 'solobrand')) return false;
    // The app's MCP is reached with a key, never with a session cookie.
    if (opts.surface === 'mcp' && opts.principal.scopes === '*' && opts.principal.kind !== 'guest') return false;
    // And the screen is a person's session, never a key: on `ui` a click is the yes of a `confirm`,
    // so a key that could call itself `ui` would run one without anybody (SB·6).
    if (opts.surface === 'ui' && (opts.principal.scopes !== '*' || opts.principal.via.kind !== 'app')) return false;
    return true;
  }

  async function exists(decl: ActionDeclaration | undefined, context: C): Promise<boolean> {
    if (decl === undefined) return false;
    if (options.active) return await options.active(decl, context);
    // Fail closed (SB·6b): with nobody to say whether its plugin is on, a plugin's action does not exist here.
    return decl.plugin === null;
  }

  return {
    declarations,

    async available(opts) {
      const out: ActionDeclaration[] = [];
      // Every gate must say yes, so the ones that ask the database go last, and a plugin is asked about
      // once: a store with 20 modules had each of its actions read `_plugin_states` for every scope of
      // the consent page (1,386 reads, one after another).
      const on = new Map<string | null, boolean>();
      for (const decl of declarations) {
        if (!surfaceOpen(decl, opts)) continue;
        if ((await permitted(decl, opts.principal, opts.context)) !== null) continue;
        let active = on.get(decl.plugin);
        if (active === undefined) on.set(decl.plugin, (active = await exists(decl, opts.context)));
        if (!active) continue;
        if (capped(decl, opts.surface, opts.principal) && (opts.principal.kind === 'guest' || !(options.credits && (await options.credits.configured(decl))))) continue;
        out.push(decl);
      }
      return out;
    },

    async run(id, rawInput, opts) {
      const locale: ActionLocale = opts.locale ?? 'es';
      const registered = registry.get(id);
      const decl = registered?.declaration;
      // Gate 1 and 2: an action that does not exist here, or not from here, looks the same as unknown.
      if (registered === undefined || decl === undefined || !(await exists(decl, opts.context))) return fail(locale, 'unknown_action');
      if (!surfaceOpen(decl, opts)) return fail(locale, 'surface_off');

      // A cookie is checked wherever it is set (the same code runs on every surface), and lands only
      // on the screen: the adapter's sink, never the result (so never the audit nor the idempotency store).
      const sink = opts.surface === 'ui' ? opts.cookies : undefined;
      const call: ActionCall<C> = {
        action: decl,
        principal: opts.principal,
        surface: opts.surface,
        locale,
        context: opts.context,
        cookie: (name, value, cookieOptions) => {
          const checked = checkCookie(decl.cookies, decl.id, name, value, cookieOptions);
          sink?.(checked);
        },
      };
      const handler = registered.handler;
      const publicGate = decl.public_credits === null ? null : options.publicCredits;
      if (publicGate === undefined) return fail(locale, 'credit_cap_missing');
      publicGate?.seal(call);
      const who = principalKey(opts.principal);
      const given: ActionInput = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput) ? (rawInput as ActionInput) : {};
      // A visitor's text that reaches a model is plain text: no control, invisible or direction-changing characters.
      const source: ActionInput = publicGate === null ? given : withEntries({}, Object.fromEntries(Object.entries(given).map(([k, v]) => [k, typeof v === 'string' ? plainText(v) : v])));
      const secrets = secretFieldsOf(decl);
      // Screen reads leave no row (they would be every page load); everything else does.
      const audited = !(opts.surface === 'ui' && decl.kind === 'read');

      const finish = async (result: ActionResult, extra: { output?: unknown; previous?: unknown; input?: unknown } = {}): Promise<ActionResult> => {
        if (audited && options.audit) {
          const entry: ActionAuditEntry = {
            action: decl.id,
            principal: who,
            surface: opts.surface,
            via: approved === null || opts.principal.via.kind !== 'app' ? opts.principal.via : { ...opts.principal.via, approval: approved },
            input: redact(extra.input ?? source, secrets),
            output: extra.output === undefined ? null : redact(extra.output, secrets),
            status: result.status,
            code: result.ok ? 'ok' : (result.error?.code ?? 'failed'),
            previous: extra.previous === undefined ? null : redact(extra.previous, secrets),
            at: now(),
          };
          try {
            await options.audit.record(entry);
          } catch (error) {
            // What ran, ran: answering `failed` would invite a second run. The loss is reported loudly.
            options.onError?.(error, decl.id);
          }
        }
        return result;
      };

      const actionId = decl.id;
      let approved: { readonly id: string; readonly by: string } | null = null;
      let reserved: string | null = null;
      let held: CreditHold | null = null;
      let fingerprintOf: string | null = null;

      try {
        // Gates 3, 4 and the permission half of 6.
        const denied = await permitted(decl, opts.principal, opts.context);
        if (denied !== null) return await finish(fail(locale, denied));

        // Gate 5: the row, filtered by its owner, BEFORE validating (someone else's row is 404, never 403).
        let record: unknown = null;
        let recordId: string | number | null = null;
        if (decl.record !== null) {
          const raw = source['id'];
          const valid = (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) || (typeof raw === 'string' && RECORD_ID.test(raw));
          if (!valid) return await finish(fail(locale, 'not_found'));
          recordId = raw as string | number;
          if (!handler.load) throw new Error(`@solobrand/actions: "${decl.id}" declares a record but has no load()`);
          record = await handler.load(call, recordId);
          if (record === null || record === undefined) return await finish(fail(locale, 'not_found'));
        }
        // Gate 6, the action's own rule on that row.
        if (handler.authorize && !(await handler.authorize(call, record))) return await finish(fail(locale, 'forbidden'));

        // Gate 7, its file first (P26-22-P6): an ActionFile the screen read, of a type the bytes prove
        // and the declaration takes. JSON can never make one, so no other surface can pass a file.
        const files: Record<string, ActionFile> = {};
        for (const name of binaryFieldsOf(decl.input)) {
          const file = source[name];
          if (!(file instanceof ActionFile) || file.size === 0) return await finish(fail(locale, 'invalid_input', { fields: { [name]: [t(locale, 'actions.error.binary_missing')] } }));
          if (file.type === null || decl.binary === null || !decl.binary.types.includes(file.type)) {
            return await finish(fail(locale, 'invalid_input', { fields: { [name]: [t(locale, 'actions.error.binary_type', { allowed: decl.binary?.types.join(', ') ?? '' })] } }));
          }
          files[name] = file;
        }
        // Gate 7: only declared fields pass.
        const rules: RuleSet | null = handler.rules ? await handler.rules(call, record) : rulesOf(parseActionFields(withoutFiles(decl.input)));
        const { id: _id, ...withFiles } = source;
        const fields = omit(withFiles, Object.keys(files));
        let input: ActionInput;
        if (rules === null) {
          // The handler validates (a FormRequest): only the declared keys reach it.
          const own: Record<string, unknown> = {};
          for (const k of Object.keys(decl.input)) if (Object.prototype.hasOwnProperty.call(fields, k)) Object.defineProperty(own, k, { value: fields[k], enumerable: true });
          input = withEntries(own, files);
        } else {
          const validated = await validator.validate(decl.record !== null ? fields : omit(source, Object.keys(files)), rules);
          if (!validated.ok) {
            const errors = validated.error instanceof AppError ? validated.error.errors : undefined;
            return await finish(fail(locale, 'invalid_input', errors ? { fields: translateFields(locale, errors) } : {}));
          }
          input = withEntries(validated.value.data, files);
        }
        const fingerprint = await sha256Hex(canonicalJson({ action: decl.id, record: recordId, input }));
        fingerprintOf = fingerprint;
        const binding: ConfirmationBinding = { action: decl.id, principal: who, fingerprint };

        const showPreview = async (): Promise<unknown> => redact(handler.preview ? await handler.preview(call, input, record) : { action: decl.id, input }, secrets);

        if (opts.preview === true) return { ok: true, status: 200, preview: await showPreview() };

        // Gate 9, looked up before the confirmation: a repeated key answers what it answered without
        // running twice — a retry of a confirmed call must not need a second yes (nor get one).
        const idemKey = opts.idempotency_key;
        if (idemKey !== undefined) {
          // Guests share one principal key: theirs would replay each other's answers.
          if (typeof idemKey !== 'string' || !IDEMPOTENCY_KEY.test(idemKey) || opts.principal.kind === 'guest') {
            return await finish(fail(locale, 'invalid_input', { fields: { idempotency_key: [t(locale, 'validation.regex')] } }), { input });
          }
          const seen = options.idempotency ? await options.idempotency.get(decl.id, who, idemKey) : null;
          if (seen !== null) return await replay(seen);
        }

        // Gate 8: `confirm` asks a human every time. On the screen the person IS pressing the button.
        // With a key nobody is pressing anything: the yes is a person's, in their own session on the
        // app's screen. What the key sends back only says «run what was approved».
        const waits = opts.surface === 'mcp' ? approvalReason(decl, input) : null;
        if (waits !== null) {
          const refused = await awaitPerson(waits, input, recordId, await showPreview());
          if (refused !== null) return await finish(refused, { input });
        } else if (decl.risk === 'confirm' && opts.surface !== 'ui') {
          if (opts.confirm !== true) {
            const preview = await showPreview();
            const result = fail(locale, 'needs_confirmation');
            // A guest has no identity to bind a yes to: it never gets a confirmation id.
            if (!options.confirmations || opts.principal.kind === 'guest') return await finish({ ...result, preview }, { input });
            const confirmation_id = await options.confirmations.issue(binding, new Date(now().getTime() + ttl * 1000));
            return await finish({ ...result, preview, confirmation_id }, { input });
          }
          const cid = opts.confirmation_id;
          if (!options.confirmations || opts.principal.kind === 'guest' || typeof cid !== 'string' || cid === '' || !(await options.confirmations.consume(cid, binding, now()))) {
            return await finish(fail(locale, 'confirmation_invalid'), { input });
          }
        }

        // The key is claimed right before running: of two simultaneous calls with it, one runs.
        const store = idemKey !== undefined ? options.idempotency : undefined;
        if (store?.reserve && idemKey !== undefined) {
          if (!(await store.reserve(decl.id, who, idemKey, fingerprint, now()))) {
            const other = await store.get(decl.id, who, idemKey);
            return await replay(other ?? { fingerprint, result: null });
          }
          reserved = idemKey;
        }

        // Credits: what end users spend is the app owner's, never without a daily cap, and the
        // hold is taken atomically before running (given back if the run does not succeed).
        if (capped(decl, opts.surface, opts.principal)) {
          // Guests share one principal: one of them would spend everyone's cap. They do not spend.
          if (opts.principal.kind === 'guest') return await settle(await finish(fail(locale, 'forbidden'), { input }));
          if (!options.credits) return await settle(await finish(fail(locale, 'credit_cap_missing'), { input }));
          const verdict = await options.credits.hold(call as ActionCall<unknown>);
          if (!verdict.ok) return await settle(await finish(fail(locale, verdict.code), { input }));
          held = verdict.held;
        }

        // Gate 10.
        const previous = handler.previous ? await handler.previous(call, input, record) : undefined;
        let data: unknown;
        try {
          const { paid } = handler;
          const withPaid = publicGate === null ? call : { ...call, paid: await publicGate.answer(call, input, async () => paid?.call(handler, call, input)) };
          data = await handler.handle(withPaid, input, record);
        } catch (error) {
          return await settle(await finish(thrown(locale, error, decl.id), { input, previous }));
        }
        if (decl.output !== null) {
          const checked = await checkOutput(decl, data);
          if (checked === null) {
            options.onError?.(new Error(`@solobrand/actions: "${decl.id}" answered outside its declared output`), decl.id);
            return await settle(await finish(fail(locale, 'output_invalid'), { input, previous }));
          }
          data = checked;
        }
        if (decl.events !== null && options.emit) {
          try {
            // What leaves for the CRM never carries a secret (SB·6).
            await options.emit(call, decl.events, redact(data, secrets));
          } catch (error) {
            options.onError?.(error, decl.id);
          }
        }
        const final = await finish({ ok: true, status: decl.status, data }, { input, output: data, previous });
        if (store && idemKey !== undefined) {
          // What is kept never carries a secret: a replay shows them redacted (they were delivered once).
          await store.put(decl.id, who, idemKey, { fingerprint, result: redact(final, secrets) as ActionResult }, now());
          reserved = null;
        }
        return final;
      } catch (error) {
        return await settle(await finish(thrown(locale, error, decl.id)));
      }

      /** null once a person's approval of exactly this was spent; else what to answer instead of running. */
      async function awaitPerson(reason: ApprovalReason, input: ActionInput, recordId: string | number | null, shown: unknown): Promise<ActionResult | null> {
        // As it will be kept and read back, so that the same thing gives the same fingerprint.
        const preview = JSON.parse(canonicalJson(shown)) as unknown;
        if (!options.approvals || opts.principal.kind === 'guest') return { ...fail(locale, 'needs_confirmation', { messageKey: 'actions.error.approval_unavailable' }), preview };
        const via = opts.principal.via;
        const binding: ApprovalBinding = {
          action: actionId,
          principal: who,
          key: via.kind === 'app' ? (via.key ?? '') : '',
          fingerprint: await sha256Hex(canonicalJson({ asked: fingerprintOf, preview })),
        };
        const waiting = (id: string, state: 'pending' | 'approved', messageKey: string): ActionResult => ({ ...fail(locale, 'needs_confirmation', { messageKey }), preview, confirmation_id: id, approval: state });
        if (opts.confirm !== true) {
          const asked = await options.approvals.ask({ ...binding, reason, record: recordId === null ? null : String(recordId), input: redact(input, secrets), preview }, now());
          if (asked === 'too_many') return fail(locale, 'rate_limited', { messageKey: 'actions.error.approval_too_many' });
          if (asked === 'too_large') return fail(locale, 'invalid_input', { messageKey: 'actions.error.approval_too_large' });
          return waiting(asked.id, asked.state, asked.state === 'approved' ? 'actions.error.approval_ready' : 'actions.error.approval_needed');
        }
        const id = opts.confirmation_id;
        if (typeof id !== 'string' || id === '') return fail(locale, 'confirmation_invalid');
        const answer = await options.approvals.redeem(id, binding, now());
        if (answer.state === 'pending') return waiting(id, 'pending', 'actions.error.approval_pending');
        if (answer.state === 'declined') return fail(locale, 'confirmation_invalid', { messageKey: 'actions.error.approval_declined' });
        if (answer.state !== 'approved') return fail(locale, 'confirmation_invalid');
        approved = { id, by: answer.by };
        return null;
      }

      /** A stored entry for this key: its answer, or a conflict (other input, or still running). */
      async function replay(seen: IdempotencyEntry): Promise<ActionResult> {
        if (seen.fingerprint !== fingerprintOf) return await finish(fail(locale, 'idempotency_conflict'));
        if (seen.result === null) return await finish(fail(locale, 'conflict', { messageKey: 'actions.error.idempotency_pending' }));
        return { ...seen.result, replayed: true };
      }

      /** A run that did not succeed frees its reservation (a retry can run) and its credits. */
      async function settle(result: ActionResult): Promise<ActionResult> {
        if (held !== null && options.credits) {
          try {
            await options.credits.release(call as ActionCall<unknown>, held);
          } catch (error) {
            options.onError?.(error, actionId);
          }
          held = null;
        }
        if (reserved !== null && options.idempotency?.release) {
          try {
            await options.idempotency.release(actionId, who, reserved);
          } catch (error) {
            options.onError?.(error, actionId);
          }
          reserved = null;
        }
        return result;
      }
    },
  };

  /**
   * The output, only its declared fields, or null when it does not fit them. Lists are checked item by item.
   * A `json` field is any JSON value, `[]` and `{}` included: `required` would take an empty list for a missing one,
   * so it is checked here (present unless `sometimes`, null only if `nullable`) and the rest by the validator.
   */
  async function checkOutput(decl: ActionDeclaration, data: unknown): Promise<unknown> {
    const fields = parseActionFields(decl.output ?? {});
    const json = fields.filter((f) => f.type === 'json');
    const rules = rulesOf(fields.filter((f) => f.type !== 'json'));
    const one = async (item: unknown): Promise<unknown> => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
      const checked = await validator.validate(item as ActionInput, rules);
      if (!checked.ok) return null;
      const out: Record<string, unknown> = { ...checked.value.data };
      for (const f of json) {
        const value = Object.prototype.hasOwnProperty.call(item, f.name) ? (item as Record<string, unknown>)[f.name] : undefined;
        if (value === undefined) {
          if (f.rules.includes('sometimes')) continue;
          return null;
        }
        if (value === null && !f.nullable) return null;
        Object.defineProperty(out, f.name, { value, enumerable: true, writable: true, configurable: true });
      }
      return out;
    };
    if (Array.isArray(data)) {
      const out: unknown[] = [];
      for (const item of data) {
        const c = await one(item);
        if (c === null) return null;
        out.push(c);
      }
      return out;
    }
    return one(data);
  }
}
