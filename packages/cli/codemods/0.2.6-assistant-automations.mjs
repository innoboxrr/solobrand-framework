/**
 * 0.2.6 (P26-22-F2): an existing app gets what `sb new` writes now, so nobody copies it by hand:
 *
 *   1. app/routes/solobrand.ts (an app with the two doors): door B's OAuth, so a person connects their AI by
 *      signing in, and the assistant's two routes and its switch in door A. app.json declares the routes.
 *   2. bootstrap/app.ts: `automationsProvider`, managed by whoever its `pluginsProvider` says.
 *   3. web/src: the automations' page and its link in the menu, and `<Assistant />` in the panel's layout.
 *
 * Nothing is switched on. OAuth is behind door B's switch and the assistant behind its own: both are the
 * owner's, in SoloBrand's console. An automation exists when a manager makes one.
 *
 * Each part is added whole or not at all, only next to lines `sb new` wrote (they may be among the app's
 * own); what does not fit is left alone and told. What is already there stays as it is.
 */
export const description = 'the assistant, door B by OAuth and the automations, as `sb new` mounts them (all switched off)';

const OAUTH = {
  comment: "Door B's OAuth 2.1: discovery, the client's registration, the person's consent, tokens, and\n  // the page where each person sees and ends their connections.",
  routes: ['GET /.well-known/oauth-protected-resource', 'GET /.well-known/oauth-protected-resource/mcp', 'GET /.well-known/oauth-authorization-server', 'POST /auth/oauth/register', 'GET /auth/oauth/authorize', 'POST /auth/oauth/authorize', 'POST /auth/oauth/token', 'POST /auth/oauth/revoke', 'GET /auth/oauth/connections', 'POST /auth/oauth/connections'],
  exempt: {
    'POST /auth/oauth/register': "Door B's OAuth: a client registers itself; it gives access to nothing",
    'POST /auth/oauth/authorize': "Door B's OAuth: the person signs in and consents on the app's own page",
    'POST /auth/oauth/token': "Door B's OAuth: a code or a refresh token becomes tokens",
    'POST /auth/oauth/revoke': "Door B's OAuth: the client ends its connection",
    'POST /auth/oauth/connections': "Door B's OAuth: the person ends one of their connections",
  },
};
const ASSISTANT = {
  comment: 'The assistant: whether it is there for this person, and one turn of the conversation.',
  routes: ['GET /api/assistant', 'POST /api/assistant'],
  exempt: { 'POST /api/assistant': "The assistant: it runs declared actions through the runner, with the person's session and their click" },
};

export const PAGE = `/** «When this happens, do that»: for who manages the app (\`automationsProvider\`, bootstrap/app.ts). */
import { Automations, useAuth } from '@solobrand/react';

export function AutomationsPage() {
  const { client } = useAuth();
  return <Automations client={client} />;
}
`;
export const LINK = `/** The menu's link to the automations: only for who makes them, with how many runs wait for their answer. */
import { Badge, useAuth, useAutomationsAccess, useT } from '@solobrand/react';
import { NavLink, useLocation } from 'react-router-dom';

export function AutomationsLink({ className }: { className: (state: { isActive: boolean }) => string }) {
  const { client } = useAuth();
  const t = useT();
  const { enabled, waiting } = useAutomationsAccess(client, useLocation().pathname);
  if (!enabled) return null;
  return (
    <NavLink to="/app/automations" className={className}>
      <span>{t('automations.title')}</span>{' '}
      {waiting > 0 && <Badge tone="warning">{waiting}</Badge>}
    </NavLink>
  );
}
`;

/** The one match of a pattern, or null when there is none or more than one. */
function only(source, pattern) {
  const all = [...source.matchAll(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`))];
  return all.length === 1 ? all[0] : null;
}
const insert = (source, at, text) => source.slice(0, at) + text + source.slice(at);
const routeLines = (router, handler, routes) =>
  routes.map((r) => {
    const [method, path] = r.split(' ');
    return `  ${router}.${method.toLowerCase()}('${path}', (ctx) => ${handler}.handle(ctx));\n`;
  }).join('');
/** After the last import of the file's head. */
function afterImports(source, line) {
  const last = [...source.matchAll(/^import [^;]*;\n/gm)].pop();
  return last === undefined ? null : insert(source, last.index + last[0].length, line);
}

/** `name` added to the one-line import of `from`, where its order asks; null without such an import. */
export function importName(source, from, name) {
  const m = only(source, new RegExp(`^import \\{ ([^}\\n]+) \\} from '${from}';$`, 'm'));
  if (m === null) return null;
  const names = m[1].split(',').map((n) => n.trim());
  if (names.includes(name)) return source;
  const at = names.findIndex((n) => n.localeCompare(name) > 0);
  names.splice(at === -1 ? names.length : at, 0, name);
  return source.replace(m[0], `import { ${names.join(', ')} } from '${from}';`);
}

/** Where a call that opens at `open` (its parenthesis) ends, or -1. */
function closing(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/** app/routes/solobrand.ts with each part it lacks: `added` says which, `missing` which did not fit. */
export function wireDoors(source) {
  const added = [];
  const missing = [];
  let out = source;
  const atRoutesEnd = (text) => {
    const fn = only(out, /^export function solobrandRoutes\((\w+): Router\): void \{$/m);
    const end = fn === null ? -1 : out.indexOf('\n}', fn.index);
    return end === -1 ? null : insert(out, end + 1, text(fn[1]));
  };

  if (!/\boauth\s*:|\.oauth\b/.test(out)) {
    const door = only(out, /const (\w+) = appMcp\(\{(\n)?/);
    const routed = door === null ? null : atRoutesEnd((router) => `  // ${OAUTH.comment}\n${routeLines(router, `${door[1]}.oauth`, OAUTH.routes)}`);
    if (routed === null) missing.push('oauth');
    else {
      out = insert(routed, door.index + door[0].length, door[2] === undefined ? ' oauth: true,' : '  oauth: true,\n');
      added.push('oauth');
    }
  }

  if (!out.includes('appAssistant')) {
    const door = only(out, /const (\w+) = appMcp\(/);
    const imported = only(out, /^import \{ [^}\n]*\bappMcp\b[^}\n]*\} from '@solobrand\/mcp\/runtime';$/m);
    const operations = only(out, /operations: mcpSettingsOperations\(\)/);
    const end = door === null ? -1 : closing(out, door.index + door[0].length - 1);
    const free = !/\bassistant\b\s*=/.test(out);
    const routed = door === null ? null : atRoutesEnd((router) => `  // ${ASSISTANT.comment}\n${routeLines(router, 'assistant', ASSISTANT.routes)}`);
    if (door === null || imported === null || operations === null || end === -1 || out[end + 1] !== ';' || !free || routed === null) missing.push('assistant');
    else {
      out = insert(
        routed,
        end + 2,
        "\n// The same actions and the same team as door B. `appAssistant({ ...doorB.wiring, instructions: '…' })` tells\n// it what it should know about this app: its business, its tone, what not to promise.\n".replace('doorB', door[1]) + `const assistant = appAssistant(${door[1]}.wiring);`,
      );
      out = out.replace(operations[0], 'operations: { ...mcpSettingsOperations(), ...assistantSettingsOperations() }');
      out = out.replace("reads and moves door B's switch and its credit caps.", 'reads and moves the switches (door B, the assistant) and the credit caps.');
      out = out.replace(imported[0], `import { appAssistant, assistantSettingsOperations } from '@solobrand/mcp/assistant';\n${imported[0]}`);
      added.push('assistant');
    }
  }
  return { source: out, added, missing };
}

/** app.json with the routes of these parts in `public.routes` and `actions_exempt`; its own lines keep their bytes. */
export function declareRoutes(text, parts) {
  const spec = JSON.parse(text);
  const listed = new Set(spec.public?.routes ?? []);
  const exempted = spec.actions_exempt ?? {};
  const routes = parts.flatMap((p) => p.routes).filter((r) => !listed.has(r));
  const exempt = Object.entries(Object.assign({}, ...parts.map((p) => p.exempt))).filter(([k]) => exempted[k] === undefined);
  if (routes.length === 0 && exempt.length === 0) return null;
  const wanted = { ...spec, public: { ...spec.public, routes: [...listed, ...routes] }, actions_exempt: { ...exempted, ...Object.fromEntries(exempt) } };

  let out = text;
  if (routes.length > 0) out = out.replace(/("public"\s*:\s*\{\s*"routes"\s*:\s*\[[^\]]*?)(\s*\])/, (_all, head, tail) => `${head},${routes.map((r) => `\n      ${JSON.stringify(r)}`).join(',')}${tail}`);
  if (exempt.length > 0) out = out.replace(/("actions_exempt"\s*:\s*\{(?:\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*",?)+)(\s*\})/, (_all, head, tail) => `${head},${exempt.map(([k, v]) => `\n    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',')}${tail}`);
  try {
    if (JSON.stringify(JSON.parse(out)) === JSON.stringify(wanted)) return out;
  } catch {
    // Written in another shape: whole, below.
  }
  return `${JSON.stringify(wanted, null, 2)}\n`;
}

/** bootstrap/app.ts with the automations next to the plugins, managed by the same rule; null when it does not fit. */
export function wireBootstrap(source) {
  const plugins = only(source, /^( *)pluginsProvider\(\{ .*\bset: (\w+)\b.*\bauthorize: (\w+)\b.*\}\),\n/m);
  const from = /^import [^;]*from '\.\.\/app\/[^']*';\n/m.exec(source);
  if (plugins === null || from === null || !/^import /m.test(source)) return null;
  const spec = /^import (\w+) from '\.\.\/app\.json';$/m.exec(source)?.[1];
  const actions = /^import \{ actions \} from '\.\.\/app\/actions\.generated\.js';$/m.test(source);
  // The names it would add are something else there.
  if ((spec === undefined && /\bspec\b/.test(source)) || (!actions && /^import [^;]*\bactions\b[^;]*from/m.test(source.replace(/from '[^']*'/g, 'from')))) return null;
  const [line, indent, set, authorize] = plugins;
  const at = plugins.index + line.length;
  let out = insert(
    source,
    at,
    `${indent}// «When this happens, run that action»: made by the same managers on /app/automations, under\n${indent}// /api/automations. Alone runs only what an action declares (\`autonomy: auto\`); the rest waits for a click.\n` +
      `${indent}automationsProvider({ actions: [...actions, ...${set}.actions], models: ${spec ?? 'spec'}.models, plugins: ${set}.plugins, authorize: ${authorize} }),\n`,
  );
  out = insert(out, from.index, `${spec === undefined ? "import spec from '../app.json';\n" : ''}${actions ? '' : "import { actions } from '../app/actions.generated.js';\n"}`);
  return insert(out, out.search(/^import /m), "import { automationsProvider } from '@solobrand/actions/automations';\n");
}

/** web/src/App.tsx with the page's route next to the panel's index; null when it does not fit. */
export function wirePage(source) {
  const index = only(source, /^( *)<Route index element=\{<(\w+) \/>\} \/>\n/m);
  const imported = index === null ? null : only(source, new RegExp(`^import \\{ ${index[2]} \\} from '\\./pages/[^']+';\\n`, 'm'));
  if (index === null || imported === null || /path="automations"/.test(source)) return null;
  const out = insert(source, index.index + index[0].length, `${index[1]}<Route path="automations" element={<AutomationsPage />} />\n`);
  return insert(out, imported.index, "import { AutomationsPage } from './pages/AutomationsPage.js';\n");
}

/** The layout with the menu's link; null when it does not fit. */
export function wireLink(source) {
  const nav = only(source, /^( *)<\/nav>\n/m);
  if (nav === null || !/^const link = \(\{ isActive \}: \{ isActive: boolean \}\): string =>/m.test(source)) return null;
  return afterImports(insert(source, nav.index, `${nav[1]}  <AutomationsLink className={link} />\n`), "import { AutomationsLink } from './AutomationsLink.js';\n");
}

/** The layout with the assistant's button, last in the frame; null when it does not fit. */
export function wireAssistant(source) {
  const start = source.indexOf('export function AppLayout()');
  if (start === -1) return null;
  const body = source.slice(start);
  const auth = only(body, /const \{ ([^}\n]+) \} = useAuth\(\);/);
  const end = body.indexOf('\n    </div>\n  );\n}');
  if (auth === null || end === -1 || body.split('\n  return (\n').length !== 2) return null;
  const names = auth[1].split(',').map((n) => n.trim());
  if (names.some((n) => n.startsWith('client:') || n.startsWith('...'))) return null;
  let out = insert(body, end + 1, "      {/* Nothing until the app's owner turns it on (app/routes/solobrand.ts). */}\n      <Assistant client={client} />\n");
  if (!names.includes('client')) out = out.replace(auth[0], `const { ${[...names, 'client'].join(', ')} } = useAuth();`);
  return importName(source.slice(0, start) + out, '@solobrand/react', 'Assistant');
}

async function readOrNull(api, path) {
  try {
    return (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

const DOCS = '(docs: actions, «Existing apps»)';

export default async function (api) {
  const layoutPath = 'web/src/layouts/AppLayout.tsx';
  let layout = await readOrNull(api, layoutPath);
  const layoutBefore = layout;

  // 1. The doors.
  const DOORS = 'app/routes/solobrand.ts';
  const doors = await readOrNull(api, DOORS);
  const specText = await readOrNull(api, 'app.json');
  if (doors === null) api.log(`${DOORS}: this app has no doors; mount them from a new app to have the assistant ${DOCS}`);
  else {
    const { source, added, missing } = wireDoors(doors);
    let declared = null;
    try {
      const parts = [...(added.includes('oauth') ? [OAUTH] : []), ...(added.includes('assistant') ? [ASSISTANT] : [])];
      declared = specText === null || parts.length === 0 ? null : { text: declareRoutes(specText, parts) };
    } catch {
      missing.push(...added.splice(0));
    }
    if (added.length > 0 && declared !== null) {
      await api.write(DOORS, source);
      if (declared.text !== null) await api.write('app.json', declared.text);
      if (added.includes('oauth')) api.log(`${DOORS}: door B stays as its owner has it switched; if it is already on, people can now also connect by signing in (OAuth), not only with a key`);
      if (added.includes('assistant')) api.log(`${DOORS}: the assistant, switched off until the owner turns it on in SoloBrand's console`);
    }
    for (const part of missing) api.log(`${DOORS}: not the shape sb new wrote; add ${part === 'oauth' ? "door B's OAuth" : 'the assistant'} by hand ${DOCS}`);
    const there = added.includes('assistant') || doors.includes('appAssistant(');
    if (there && layout !== null && !/<Assistant\b/.test(layout)) {
      const next = wireAssistant(layout);
      if (next === null) api.log(`${layoutPath}: not the shape sb new wrote; put <Assistant client={client} /> in your panel's layout by hand ${DOCS}`);
      else {
        layout = next;
        api.log(`${layoutPath}: <Assistant /> (nothing on screen while it is off)`);
      }
    }
    if (there && /buyersProvider\(/.test((await readOrNull(api, 'bootstrap/app.ts')) ?? '')) api.log('To offer the assistant to your buyers too, put <Assistant audience="buyer" /> in the store\'s layout; it shows once the owner turns it on for customers');
  }

  // 2 and 3. The automations: the provider, and only then their page.
  const BOOT = 'bootstrap/app.ts';
  const boot = await readOrNull(api, BOOT);
  if (boot !== null && !boot.includes('automationsProvider')) {
    const own = [];
    for (const path of await api.files((p) => /^(app|plugins\/[^/]+\/app)\/.+\.ts$/.test(p))) if (/['"`](?:\/api)?\/automations\b/.test(await api.read(path))) own.push(path);
    const next = own.length > 0 || (await readOrNull(api, 'app/actions.generated.ts')) === null ? null : wireBootstrap(boot);
    if (own.length > 0) api.log(`${own[0]}: this app already has an /api/automations of its own; mount automationsProvider with another \`prefix\` by hand ${DOCS}`);
    else if (next === null) api.log(`${BOOT}: not the shape sb new wrote; add automationsProvider by hand ${DOCS}`);
    else {
      await api.write(BOOT, next);
      api.log(`${BOOT}: automationsProvider, managed by whoever manages the plugins`);
      const worker = await readOrNull(api, 'src/worker.ts');
      if (worker !== null && !worker.includes('runPluginTasks(')) api.log('src/worker.ts: the cron does not call runPluginTasks; scheduled automations need it');

      const APP = 'web/src/App.tsx';
      const app = await readOrNull(api, APP);
      const page = app === null ? null : wirePage(app);
      if (page === null) api.log(`${APP}: not the shape sb new wrote; add the page of <Automations /> by hand ${DOCS}`);
      else {
        await api.write(APP, page);
        if ((await readOrNull(api, 'web/src/pages/AutomationsPage.tsx')) === null) await api.write('web/src/pages/AutomationsPage.tsx', PAGE);
        api.log(`${APP}: /app/automations`);
        const linked = layout === null ? null : wireLink(layout);
        if (linked === null) api.log(`${layoutPath}: not the shape sb new wrote; link /app/automations from your menu by hand ${DOCS}`);
        else {
          layout = linked;
          if ((await readOrNull(api, 'web/src/layouts/AutomationsLink.tsx')) === null) await api.write('web/src/layouts/AutomationsLink.tsx', LINK);
          api.log(`${layoutPath}: the menu's link, only for who manages the app`);
        }
      }
    }
  }
  if (layout !== null && layout !== layoutBefore) await api.write(layoutPath, layout);
}
