/**
 * The app's MCP switch (A6, design §8.2): door B is OFF when the app is born, and only the app's
 * owner turns it on — first for the team, later for the customers. It lives in the app's own D1
 * (`sb_mcp_settings`), never in code, env or `app.json`: a clone of a template starts with an
 * empty D1, so its door is off even when the template's was on (§3.8).
 *
 * The owner turns it on from SoloBrand's console (P4), through the app's signed channel; the
 * functions here are what that channel calls. `mcpReadiness` tells the console which actions that
 * spend credits still lack their cap (they stay hidden and refused until it is set, design §6).
 */
import { creditCaps, type ActionDeclaration, type ActionSurface } from '@solobrand/actions';
import type { Database } from '@solobrand/db';

export const MCP_SETTINGS_TABLE = 'sb_mcp_settings';

/** Who the switch lets in. `team`: the app's users (and managers). `customers`: its buyers. */
export type McpAudience = 'team' | 'customers';
export const MCP_AUDIENCES: readonly McpAudience[] = ['team', 'customers'];

export interface McpSwitch {
  readonly team: boolean;
  readonly customers: boolean;
}

/** Everything off: what a new app, a clone and an unreadable table mean. */
export const MCP_OFF: McpSwitch = Object.freeze({ team: false, customers: false });

const ready = new WeakMap<object, Set<string>>();

async function ensureTable(db: Database, table: string): Promise<void> {
  const done = ready.get(db) ?? new Set<string>();
  if (done.has(table)) return;
  await db.execute(`CREATE TABLE IF NOT EXISTS ${table} (
  audience TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`);
  ready.set(db, done.add(table));
}

/** A switch per audience in a table of its own. A missing row is off; only the exact value 1 is on. */
export async function audienceSwitch(db: Database, table: string): Promise<McpSwitch> {
  await ensureTable(db, table);
  const rows = await db.select<{ audience: string; enabled: number }>(`SELECT audience, enabled FROM ${table}`);
  const on = (audience: McpAudience): boolean => rows.some((r) => r.audience === audience && Number(r.enabled) === 1);
  return { team: on('team'), customers: on('customers') };
}

/** Turns one audience on or off. Throws on an unknown audience (a typo must not turn anything on). */
export async function setAudience(db: Database, table: string, audience: McpAudience, enabled: boolean, now: Date = new Date()): Promise<McpSwitch> {
  if (!MCP_AUDIENCES.includes(audience)) throw new Error(`@solobrand/mcp: "${String(audience)}" is not an audience (team, customers)`);
  if (typeof enabled !== 'boolean') throw new Error('@solobrand/mcp: enabled must be true or false');
  await ensureTable(db, table);
  await db.execute(
    `INSERT INTO ${table} (audience, enabled, updated_at) VALUES (?, ?, ?) ON CONFLICT (audience) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    [audience, enabled ? 1 : 0, now.getTime()],
  );
  return audienceSwitch(db, table);
}

export const ensureMcpTables = (db: Database): Promise<void> => ensureTable(db, MCP_SETTINGS_TABLE);

/** Door B's switch as stored. */
export const mcpSwitch = (db: Database): Promise<McpSwitch> => audienceSwitch(db, MCP_SETTINGS_TABLE);

/** Turns door B on or off for one audience. */
export const setMcpAudience = (db: Database, audience: McpAudience, enabled: boolean, now?: Date): Promise<McpSwitch> => setAudience(db, MCP_SETTINGS_TABLE, audience, enabled, now);

export interface McpReadiness {
  /** Actions on the `mcp` surface that spend credits and have no cap (own or `'*'`): hidden and refused until set. */
  readonly missingCaps: readonly string[];
}

/** What the owner's console shows before turning the door on: the actions that still need a credit cap. */
export async function mcpReadiness(db: Database, declarations: readonly ActionDeclaration[], surface: ActionSurface = 'mcp'): Promise<McpReadiness> {
  const caps = await creditCaps(db);
  const all = Object.prototype.hasOwnProperty.call(caps, '*');
  const missingCaps = declarations
    .filter((d) => d.surfaces.includes(surface) && d.credits !== 'none')
    .filter((d) => !all && !Object.prototype.hasOwnProperty.call(caps, d.id))
    .map((d) => d.id)
    .sort();
  return { missingCaps };
}
