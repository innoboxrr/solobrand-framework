/**
 * The owner's console for door B, through door A (P4): `mcp.settings.get` and `mcp.settings.set`,
 * two signed operations of `@solobrand/actions`' door (`solobrandActions({ …, operations })`). The
 * door signs, dedupes, resolves the actor to an ACTIVE owner of the app and audits each call; these
 * only read and write the switch (`sb_mcp_settings`) and the credit caps (`sb_action_credit_caps`).
 *
 *   solobrandActions({ actions, actor, operations: mcpSettingsOperations() })
 *
 *   mcp.settings.get {}                                    → { enabled, caps, missing_caps, serves }
 *   mcp.settings.set { caps?: { '<action>'|'*': { daily, per_call } | null },
 *                      enabled?: { team?: boolean, customers?: boolean } } → the same, after
 *
 * `set` checks EVERYTHING before writing anything. It never turns an audience on while an action of
 * the app's MCP that spends credits still lacks its cap — counting the caps of the same call (SB·6b,
 * design §6) — and an unknown audience, action or key is `invalid_input`, never a partial write.
 * `customers` is never on without `team` (7.14): turning customers on while the team is off is a
 * `conflict`; turning the team off turns customers off too (turning off is always allowed, SB·6b).
 * Caps are written before the switch.
 *
 * `mcp.settings` also answers `serves`: how many actions a key or a connection could ever reach, for
 * the team and for the buyers. An assistant only sees actions whose `scope` the app declares
 * (`auth.api_tokens.scopes`); without one there is no OAuth and no tool, so the door would open onto
 * nothing. Turning it on is then a `conflict` with `enabled: ['no_scoped_actions']`.
 */
import {
  ACTION_ID,
  ACTION_STATUS,
  ALL_ACTIONS,
  CREDIT_CAP_MAX,
  actionsMessages,
  creditCaps,
  setCreditCap,
  type ActionDeclaration,
  type ActionErrorCode,
  type ActionResult,
  type ActionSurface,
  type CreditCap,
  type SolobrandOperation,
  type SolobrandOperationCall,
} from '@solobrand/actions';
import { authTokens } from '@solobrand/auth';
import { dbTokens, type Database } from '@solobrand/db';
import { audienceSwitch, MCP_AUDIENCES, MCP_SETTINGS_TABLE, mcpReadiness, setAudience, type McpAudience, type McpSwitch } from './settings.js';
import { offerable } from './tools.js';

export const MCP_SETTINGS_GET = 'mcp.settings.get';
export const MCP_SETTINGS_SET = 'mcp.settings.set';

/** What both operations answer in `result.data`. */
export interface McpSettings {
  readonly enabled: McpSwitch;
  /** Every cap set, by action id (`'*'`: every action without its own), in credits. */
  readonly caps: Readonly<Record<string, { readonly daily: number; readonly per_call: number }>>;
  /** Actions of the app's MCP that spend credits and have no cap: hidden and refused until set. */
  readonly missing_caps: readonly string[];
  /** Only for the app's MCP: the actions a credential could reach at most. Each person still sees only their own. */
  readonly serves?: McpServes;
}

export interface McpServes {
  /** Actions with a declared scope that a member of the team may be allowed to run. */
  readonly team: number;
  /** Actions with a declared scope for the app's buyers (`who.buyer`). */
  readonly buyers: number;
}

type Fields = Record<string, string[]>;

function refusal(call: SolobrandOperationCall, code: ActionErrorCode, fields?: Fields): ActionResult {
  const key = `actions.error.${code}`;
  const message = call.runner.translate ? call.runner.translate(call.locale, key) : (actionsMessages[call.locale][key] ?? code);
  return { ok: false, status: ACTION_STATUS[code], error: { code, message, ...(fields !== undefined ? { fields } : {}) } };
}

function databaseOf(call: SolobrandOperationCall): Database {
  return call.context.container.make(dbTokens.database);
}

function nowOf(call: SolobrandOperationCall): Date {
  return call.runner.now ? call.runner.now() : call.context.app.clock.now();
}

/** What a pair of operations governs: a surface, its switch's table, and what of the framework spends there too. */
export interface SwitchedSurface {
  /** `mcp.settings`, `assistant.settings`: the operations are `<name>.get` and `<name>.set`. */
  readonly name: string;
  readonly surface: ActionSurface;
  readonly table: string;
  /** Actions of the framework itself on that surface (the assistant's own turn). */
  readonly own?: readonly ActionDeclaration[];
  /** The surface takes keys: only actions with a scope the app declares can be reached through it. */
  readonly scoped?: boolean;
}

/** What a credential could reach on the surface; undefined where a session is enough (the assistant). */
function servesOf(on: SwitchedSurface, call: SolobrandOperationCall): McpServes | undefined {
  if (on.scoped !== true) return undefined;
  const { container } = call.context;
  const tokens = container.has(authTokens.config) ? container.make(authTokens.config).tokens : null;
  const declared = new Set(tokens?.enabled === true ? tokens.scopes : []);
  const reachable = actionsOf(on, call).filter((d) => d.who.scope !== undefined && declared.has(d.who.scope) && offerable(d, on.surface));
  // `buyer` alone (a scope beside it does not widen it) is for buyers only.
  const forTeam = (d: ActionDeclaration): boolean => d.who.buyer !== true || d.who.user === true || d.who.owner === true || d.who.permission !== undefined;
  return { team: reachable.filter(forTeam).length, buyers: reachable.filter((d) => d.who.buyer === true).length };
}

/** Only the actions that can reach the surface count for its readiness. */
function actionsOf(on: SwitchedSurface, call: SolobrandOperationCall): readonly ActionDeclaration[] {
  return [...call.declarations, ...(on.own ?? [])].filter((d) => d.surfaces.includes(on.surface));
}

async function settingsOf(on: SwitchedSurface, call: SolobrandOperationCall): Promise<McpSettings> {
  const db = databaseOf(call);
  const serves = servesOf(on, call);
  const caps: Record<string, { daily: number; per_call: number }> = {};
  for (const [action, cap] of Object.entries(await creditCaps(db))) Object.defineProperty(caps, action, { value: { daily: cap.daily, per_call: cap.perCall }, enumerable: true });
  return { enabled: await audienceSwitch(db, on.table), caps, missing_caps: (await mcpReadiness(db, actionsOf(on, call), on.surface)).missingCaps, ...(serves !== undefined ? { serves } : {}) };
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= CREDIT_CAP_MAX;

interface Plan {
  readonly caps: ReadonlyMap<string, CreditCap | null>;
  readonly enabled: ReadonlyMap<McpAudience, boolean>;
}

/** The whole request, checked; nothing is written unless all of it is valid. */
function planOf(input: Readonly<Record<string, unknown>>, declared: ReadonlySet<string>): { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly fields: Fields } {
  const fields: Fields = {};
  const bad = (field: string, code: string): void => {
    (fields[field] ??= []).push(code);
  };
  for (const key of Object.keys(input)) if (key !== 'caps' && key !== 'enabled') bad(key, 'unknown');

  const caps = new Map<string, CreditCap | null>();
  if (input['caps'] !== undefined) {
    if (!isRecord(input['caps'])) bad('caps', 'not_an_object');
    else {
      for (const [action, value] of Object.entries(input['caps'])) {
        const field = `caps.${action}`;
        if (action !== ALL_ACTIONS && (!ACTION_ID.test(action) || !declared.has(action))) {
          bad(field, 'unknown_action');
          continue;
        }
        if (value === null) {
          caps.set(action, null);
          continue;
        }
        if (!isRecord(value) || Object.keys(value).some((k) => k !== 'daily' && k !== 'per_call')) {
          bad(field, 'invalid');
          continue;
        }
        const { daily, per_call: perCall } = value;
        if (!isCount(daily) || !isCount(perCall) || perCall > daily) {
          bad(field, 'out_of_range');
          continue;
        }
        caps.set(action, { daily, perCall });
      }
    }
  }

  const enabled = new Map<McpAudience, boolean>();
  if (input['enabled'] !== undefined) {
    if (!isRecord(input['enabled'])) bad('enabled', 'not_an_object');
    else {
      for (const [audience, on] of Object.entries(input['enabled'])) {
        // An unknown audience never turns anything on (a typo must not open the door).
        if (!(MCP_AUDIENCES as readonly string[]).includes(audience)) bad(`enabled.${audience}`, 'unknown_audience');
        else if (typeof on !== 'boolean') bad(`enabled.${audience}`, 'not_a_boolean');
        else enabled.set(audience as McpAudience, on);
      }
    }
  }
  return Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, plan: { caps, enabled } };
}

/** The actions of the app's MCP that would still spend credits without a cap once `plan` is written. */
async function missingAfter(db: Database, declarations: readonly ActionDeclaration[], plan: Plan): Promise<string[]> {
  const caps = new Set(Object.keys(await creditCaps(db)));
  for (const [action, cap] of plan.caps) {
    if (cap === null) caps.delete(action);
    else caps.add(action);
  }
  if (caps.has(ALL_ACTIONS)) return [];
  return declarations
    .filter((d) => d.credits !== 'none' && !caps.has(d.id))
    .map((d) => d.id)
    .sort();
}

/** `mcp.settings.get` and `mcp.settings.set`, for `solobrandActions({ operations })`. */
export function mcpSettingsOperations(): Readonly<Record<string, SolobrandOperation>> {
  return switchOperations({ name: 'mcp.settings', surface: 'mcp', table: MCP_SETTINGS_TABLE, scoped: true });
}

/** The same pair for any switched surface: read, and set with everything checked before anything is written. */
export function switchOperations(on: SwitchedSurface): Readonly<Record<string, SolobrandOperation>> {
  return Object.freeze({
    [`${on.name}.get`]: async (call: SolobrandOperationCall): Promise<ActionResult> => {
      const extra = Object.keys(call.input);
      if (extra.length > 0) return refusal(call, 'invalid_input', Object.fromEntries(extra.map((k) => [k, ['unknown']])));
      return { ok: true, status: 200, data: await settingsOf(on, call) };
    },

    [`${on.name}.set`]: async (call: SolobrandOperationCall): Promise<ActionResult> => {
      const db = databaseOf(call);
      const declarations = actionsOf(on, call);
      const checked = planOf(call.input, new Set([...call.declarations, ...(on.own ?? [])].map((d) => d.id)));
      if (!checked.ok) return refusal(call, 'invalid_input', checked.fields);
      const valid = checked.plan;

      // customers only with team: asking for it alone is a conflict; the team off takes customers with it.
      const current = await audienceSwitch(db, on.table);
      const team = valid.enabled.get('team') ?? current.team;
      if (!team && valid.enabled.get('customers') === true) return { ...refusal(call, 'conflict', { 'enabled.customers': ['needs_team'] }), data: await settingsOf(on, call) };
      const enabled = new Map(valid.enabled);
      if (!team && current.customers) enabled.set('customers', false);

      // Never on while something that spends would run uncapped (counting this call's caps).
      const turningOn = [...valid.enabled.values()].some((open) => open);
      if (turningOn) {
        // Nor onto nothing: with no scoped action, nobody could connect and nobody would know why.
        const serves = servesOf(on, call);
        if (serves !== undefined && serves.team + serves.buyers === 0) return { ...refusal(call, 'conflict', { enabled: ['no_scoped_actions'] }), data: await settingsOf(on, call) };
        const missing = await missingAfter(db, declarations, valid);
        if (missing.length > 0) return { ...refusal(call, 'credit_cap_missing', { missing_caps: missing }), data: await settingsOf(on, call) };
      }

      const now = nowOf(call);
      for (const [action, cap] of valid.caps) await setCreditCap(db, action, cap, now);
      // Off before on: the switch is never, even for a moment, wider than what was asked.
      for (const [audience, open] of [...enabled].sort(([, a], [, b]) => Number(a) - Number(b))) await setAudience(db, on.table, audience, open, now);
      return { ok: true, status: 200, data: await settingsOf(on, call) };
    },
  });
}
