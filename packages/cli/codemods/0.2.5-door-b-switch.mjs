/**
 * 0.2.5 (P26-22, found by 7.32): door A of `sb new` 0.2.0–0.2.4 did not mount
 * `mcpSettingsOperations()`, so SoloBrand's console answered `unknown_op` to `mcp.settings.get|set`
 * and the owner could neither switch on the app's own MCP nor cap it. An app whose
 * `app/routes/solobrand.ts` is the shape `sb new` wrote gets the two lines; any other shape is left
 * alone and told what to add. An app without the doors (they are mounted by hand in an app older
 * than 0.2.0) has nothing to fix.
 */
export const description = "door B's switch: door A mounts mcpSettingsOperations() so SoloBrand's console can switch the app's MCP on and cap it";

const FILE = 'app/routes/solobrand.ts';
const IMPORT = "import { appMcp } from '@solobrand/mcp/runtime';";
const IMPORT_NEW = "import { appMcp, mcpSettingsOperations } from '@solobrand/mcp/runtime';";
const DOOR = 'const doorA = solobrandActions({ actions: catalog, actor: manager });';
const DOOR_NEW = "// `operations`: how SoloBrand's console reads and moves door B's switch and its credit caps.\nconst doorA = solobrandActions({ actions: catalog, actor: manager, operations: mcpSettingsOperations() });";

/** solobrand.ts with the switch's operations mounted, or null (already there, or not the shape sb new wrote). */
export function mountSwitch(source) {
  if (source.includes('mcpSettingsOperations')) return null;
  if (source.split(IMPORT).length !== 2 || source.split(DOOR).length !== 2) return null;
  return source.replace(IMPORT, IMPORT_NEW).replace(DOOR, DOOR_NEW);
}

export default async function (api) {
  let source;
  try {
    source = await api.read(FILE);
  } catch {
    return; // no doors in this app: nothing to switch
  }
  const text = source.replace(/\r\n/g, '\n');
  if (text.includes('mcpSettingsOperations')) return;
  const patched = mountSwitch(text);
  if (patched !== null) {
    await api.write(FILE, patched);
    api.log(`${FILE}: door A mounts mcpSettingsOperations() (SoloBrand's console can switch door B on and cap it)`);
  } else {
    api.log(`${FILE}: not the shape sb new wrote; add operations: mcpSettingsOperations() (from @solobrand/mcp/runtime) to solobrandActions({ … }) by hand`);
  }
}
