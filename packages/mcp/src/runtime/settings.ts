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
import { creditCaps, type ActionDeclaration } from '@solobrand/actions';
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

const DDL = `CREATE TABLE IF NOT EXISTS ${MCP_SETTINGS_TABLE} (
  audience TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

const ready = new WeakSet<object>();

export async function ensureMcpTables(db: Database): Promise<void> {
  if (ready.has(db)) return;
  await db.execute(DDL);
  ready.add(db);
}

/** The switch as stored. A missing row is off; only the exact value 1 is on. */
export async function mcpSwitch(db: Database): Promise<McpSwitch> {
  await ensureMcpTables(db);
  const rows = await db.select<{ audience: string; enabled: number }>(`SELECT audience, enabled FROM ${MCP_SETTINGS_TABLE}`);
  const on = (audience: McpAudience): boolean => rows.some((r) => r.audience === audience && Number(r.enabled) === 1);
  return { team: on('team'), customers: on('customers') };
}

/** Turns one audience on or off. Throws on an unknown audience (a typo must not turn anything on). */
export async function setMcpAudience(db: Database, audience: McpAudience, enabled: boolean, now: Date = new Date()): Promise<McpSwitch> {
  if (!MCP_AUDIENCES.includes(audience)) throw new Error(`@solobrand/mcp: "${String(audience)}" is not an MCP audience (team, customers)`);
  if (typeof enabled !== 'boolean') throw new Error('@solobrand/mcp: enabled must be true or false');
  await ensureMcpTables(db);
  await db.execute(
    `INSERT INTO ${MCP_SETTINGS_TABLE} (audience, enabled, updated_at) VALUES (?, ?, ?) ON CONFLICT (audience) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    [audience, enabled ? 1 : 0, now.getTime()],
  );
  return mcpSwitch(db);
}

export interface McpReadiness {
  /** Actions on the `mcp` surface that spend credits and have no cap (own or `'*'`): hidden and refused until set. */
  readonly missingCaps: readonly string[];
}

/** What the owner's console shows before turning the door on: the actions that still need a credit cap. */
export async function mcpReadiness(db: Database, declarations: readonly ActionDeclaration[]): Promise<McpReadiness> {
  const caps = await creditCaps(db);
  const all = Object.prototype.hasOwnProperty.call(caps, '*');
  const missingCaps = declarations
    .filter((d) => d.surfaces.includes('mcp') && d.credits !== 'none')
    .filter((d) => !all && !Object.prototype.hasOwnProperty.call(caps, d.id))
    .map((d) => d.id)
    .sort();
  return { missingCaps };
}
