/**
 * 0.2.14 (P26-22-F2): an assistant only sees actions with a scope app.json declares. An app born with
 * `auth.api_tokens: false` could turn its own MCP on and nobody could connect (sb-app-9). This writes
 * the default scopes (`<module>:read` / `<module>:write`) in app.json, the same as `sb scopes --write`.
 *
 * Only in an app that mounts its MCP (`appMcp`) and has declared no scope yet: one that already has
 * them was decided by a person. What a person should decide (the team, money, people's data, what
 * reaches people outside, buyers, a model with no owner) is not touched and is listed. The door stays as it was: born off.
 *
 * It also brings the app's copy of the template's door test (tests/solobrand.test.ts) up to date: the
 * door no longer turns on while no action declares a scope. A test the app changed is left alone.
 */
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginActionIdsOf } from './0.2.0-actions.mjs';

export const description = 'app.json: each action an assistant could use declares its default scope; the sensitive ones are listed for you to decide';

const TEST = 'tests/solobrand.test.ts';
const TEST_TYPE = '{ ok: boolean; data?: { enabled: unknown }; error?: { code: string } }';
const TEST_TYPE_NEW = '{ ok: boolean; data?: { enabled: unknown; serves?: { team: number; buyers: number } }; error?: { code: string } }';
const TEST_ON = [
  '    expect((await settings(\'mcp.settings.set\', { caps, enabled: { team: true } })).ok).toBe(true);',
  '    expect(await mcp()).toBe(401); // there, and asking for a credential',
  '    expect((await settings(\'mcp.settings.set\', { enabled: { team: false } })).ok).toBe(true);',
  '    expect(await mcp()).toBe(404);',
  '',
].join('\n');
const TEST_ON_NEW = [
  '    const on = await settings(\'mcp.settings.set\', { caps, enabled: { team: true } });',
  '    const serves = (await settings(\'mcp.settings.get\')).data?.serves ?? { team: 0, buyers: 0 };',
  '    if (serves.team + serves.buyers === 0) {',
  '      // No action declares a scope yet (`npx sb scopes`): nobody could connect, so the door stays shut.',
  '      expect(on.error?.code).toBe(\'conflict\');',
  '      expect((await settings(\'mcp.settings.set\', { caps })).ok).toBe(true);',
  '    } else {',
  '      expect(on.ok).toBe(true);',
  '      expect(await mcp()).toBe(401); // there, and asking for a credential',
  '      expect((await settings(\'mcp.settings.set\', { enabled: { team: false } })).ok).toBe(true);',
  '    }',
  '    expect(await mcp()).toBe(404);',
  '',
].join('\n');

/** The template's door test with both answers of the door, or null (done, or not the shape sb new wrote). */
export function doorTest(source) {
  if (source.split(TEST_TYPE).length !== 2 || source.split(TEST_ON).length !== 2) return null;
  return source.replace(TEST_TYPE, TEST_TYPE_NEW).replace(TEST_ON, TEST_ON_NEW);
}

/**
 * The plan of the generator this upgrade just installed, in a fresh Node process: the sb that runs
 * the codemods is the OLD one, whose `@solobrand/generator` is already loaded (see 0.2.0-actions.mjs).
 * null: app.json is not valid, before or after.
 */
function planInFreshProcess(input) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], {
    cwd: dirname(fileURLToPath(import.meta.url)),
    input: JSON.stringify(input),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });
  if (r.error?.code === 'ETIMEDOUT') throw new Error('the default scopes took more than 60 s; nothing was written');
  if (r.status !== 0) throw new Error(`the default scopes could not be computed: ${(r.stderr || r.error?.message || '').trim().split('\n').slice(-3).join(' ')}`);
  return JSON.parse(r.stdout);
}

const CHILD = `
const { declareScopes, parseSpec } = await import('@solobrand/generator');
let text = '';
for await (const chunk of process.stdin) text += chunk;
const input = JSON.parse(text);
const valid = (spec) => parseSpec(spec, { pluginActions: new Map(Object.entries(input.pluginActions)) }).ok;
const plan = valid(input.spec) ? declareScopes(input.spec) : null;
process.stdout.write(JSON.stringify(plan !== null && valid(plan.text) ? plan : null));
`;

async function updateDoorTest(api) {
  let source;
  try {
    source = (await api.read(TEST)).replace(/\r\n/g, '\n');
  } catch {
    return;
  }
  const next = doorTest(source);
  if (next !== null) await api.write(TEST, next);
  else if (!source.includes('serves')) api.log(`${TEST}: not the shape sb new wrote; if it turns door B on, expect a conflict while no action declares a scope`);
}

export default async function (api) {
  await updateDoorTest(api);
  let text;
  let doors;
  try {
    text = await api.read('app.json');
    doors = await api.read('app/routes/solobrand.ts');
  } catch {
    api.log('app.json or app/routes/solobrand.ts: not found, nothing to do');
    return;
  }
  if (!/\bappMcp\s*\(/.test(doors)) {
    api.log('the app does not mount its own MCP: nothing to do');
    return;
  }
  let tokens;
  try {
    tokens = JSON.parse(text)?.auth?.api_tokens;
  } catch {
    api.log('app.json is not JSON: left as it is');
    return;
  }
  if (typeof tokens === 'object' && tokens !== null) {
    api.log('app.json already declares its scopes: left as it is (`sb scopes` lists the actions without one)');
    return;
  }
  const plan = planInFreshProcess({ spec: text, pluginActions: await pluginActionIdsOf(api) });
  if (plan === null) {
    api.log('app.json has problems (`sb generate` lists them): no scope written; run `sb scopes --write` once it is right');
    return;
  }
  for (const a of plan.aside) api.log(`${a.id}: no scope written (${a.reason}); no assistant sees it until you decide (docs: actions)`);
  if (plan.added.length === 0) {
    api.log('app.json: no action is waiting for a default scope');
    return;
  }
  await api.write('app.json', plan.text);
  api.log(`app.json: API tokens are now ON (auth.api_tokens), and ${plan.added.length} action(s) got a default scope; the app's MCP stays as it was`);
}
