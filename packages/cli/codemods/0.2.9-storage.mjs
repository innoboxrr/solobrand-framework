/**
 * 0.2.9 (P26-22, SB·6): the bucket serves to anyone only the key prefixes app.json declares in
 * `storage.public`. This step:
 *
 *   1. wires the list into app/providers/StorageServiceProvider.ts when it is the shape `sb new`
 *      wrote (anything else is left alone and told);
 *   2. writes `"storage": { "public": [] }` into an app.json that has none, ONLY when no code of the
 *      app or its plugins calls `servePublic`: then nothing in the bucket is served to anyone.
 *      An app that serves files is not guessed for: the person declares its prefixes (as narrow as
 *      possible), and `sb verify --strict` refuses `servePublic` until then.
 */
export const description = "the bucket serves to anyone only app.json storage.public; an app that serves nothing starts with none";

const PROVIDER = 'app/providers/StorageServiceProvider.ts';
const DATABASE = 'app/providers/DatabaseServiceProvider.ts';
const DB_IMPORT = "import { createDatabase, dbTokens } from '@solobrand/db';";
const DB_IMPORT_NEW = "import { createDatabase, d1From, dbTokens } from '@solobrand/db';";
const IS_D1 = "function isD1(value: unknown): value is D1Database {\n  return typeof value === 'object' && value !== null && typeof (value as { prepare?: unknown }).prepare === 'function';\n}\n\n";
const DB_READ = "      const d1 = app.env[binding];\n      if (!isD1(d1)) throw";
const DB_READ_NEW = "      // Only a D1 comes out of d1From (never the bucket): the environment is not read by a name here.\n      const d1 = d1From(app.env, binding);\n      if (d1 === null) throw";

/**
 * DatabaseServiceProvider reading its binding through d1From (0.2.9): `app.env[binding]` is an
 * environment read by a name `sb verify --strict` cannot tell from the bucket's. Null when done or
 * not the shape sb new wrote.
 */
export function d1Provider(source) {
  if (source.includes('d1From')) return null;
  if (source.split(DB_IMPORT).length !== 2 || source.split(IS_D1).length !== 2 || source.split(DB_READ).length !== 2) return null;
  return source.replace(DB_IMPORT, DB_IMPORT_NEW).replace(IS_D1, '').replace(DB_READ, DB_READ_NEW);
}
const OLD_IMPORT = "import { isStrongAppKey } from '../support/appKey.js';";
const NEW_IMPORT = [
  OLD_IMPORT,
  "import spec from '../../app.json';",
  '',
  '/** app.json `storage.public`; absent only in an app that has not declared it yet. */',
  'const publicPrefixes = (spec as { readonly storage?: { readonly public?: readonly string[] } }).storage?.public;',
].join('\n');
const OLD_CALL = '  const inner = storageProvider({ binding: databaseConfig.schema.parse(databaseConfig.defaults({})).files });';
const NEW_CALL = '  const inner = storageProvider({ binding: databaseConfig.schema.parse(databaseConfig.defaults({})).files, ...(publicPrefixes === undefined ? {} : { public: publicPrefixes }) });';
const OLD_DOC = ' * with `app.errors.app_key_missing`, the first time files are used.\n */';
const NEW_DOC = [
  ' * with `app.errors.app_key_missing`, the first time files are used.',
  ' *',
  ' * `storage.public` of app.json (0.2.9): the key prefixes served to anyone. `servePublic` answers',
  " * 404 for any other key; `sb new` starts with none (nothing in the bucket is public).",
  ' */',
].join('\n');

/** The provider with app.json's list wired in, or null (already there, or not the shape sb new wrote). */
export function wireProvider(source) {
  if (source.includes('publicPrefixes')) return null;
  if (source.split(OLD_IMPORT).length !== 2 || source.split(OLD_CALL).length !== 2) return null;
  let out = source.replace(OLD_IMPORT, NEW_IMPORT).replace(OLD_CALL, NEW_CALL);
  if (out.split(OLD_DOC).length === 2) out = out.replace(OLD_DOC, NEW_DOC);
  return out;
}

/** app.json with `"storage": { "public": [] }` before `models` (or at the end), or null when it has one. */
export function addEmptyStorage(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || 'storage' in parsed) return null;
  const block = '  "storage": {\n    "public": []\n  },\n';
  for (const key of ['"actions_exempt"', '"models"']) {
    const at = text.indexOf(`\n  ${key}:`);
    if (at !== -1) return `${text.slice(0, at + 1)}${block}${text.slice(at + 1)}`;
  }
  return null;
}

async function readOrNull(api, path) {
  try {
    return await api.read(path);
  } catch {
    return null;
  }
}

/** Where the app's or its plugins' server code calls servePublic of @solobrand/storage. */
async function servesPublic(api) {
  const out = [];
  for (const path of await api.files((p) => (/^app\//.test(p) || /^plugins\/[^/]+\/app\//.test(p)) && /\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/.test(p) && !/\.test\.[a-z]+$/.test(p))) {
    const text = await api.read(path);
    // Imported by name (or a namespace) from @solobrand/storage AND called: a comment does not count.
    const imported = /import\s*\{[^}]*\bservePublic\b[^}]*\}\s*from\s*['"]@solobrand\/storage['"]/.test(text) || /import\s*\*\s*as\s+\w+\s+from\s*['"]@solobrand\/storage['"]/.test(text);
    if (imported && /\bservePublic\s*\(/.test(text)) out.push(path);
  }
  return out;
}

export default async function (api) {
  const database = await readOrNull(api, DATABASE);
  if (database !== null && !database.includes('d1From')) {
    const next = d1Provider(database.replace(/\r\n/g, '\n'));
    if (next !== null) {
      await api.write(DATABASE, next);
      api.log(`${DATABASE}: the database binding is read through d1From (never as env[name])`);
    } else if (/env\[\s*binding\s*\]/.test(database)) {
      api.log(`${DATABASE}: not the shape sb new wrote; read the D1 with d1From(app.env, binding) of @solobrand/db instead of app.env[binding], or sb verify --strict refuses it`);
    }
  }
  const provider = await readOrNull(api, PROVIDER);
  if (provider !== null) {
    const wired = wireProvider(provider.replace(/\r\n/g, '\n'));
    if (wired !== null) {
      await api.write(PROVIDER, wired);
      api.log(`${PROVIDER}: storageProvider gets app.json storage.public`);
    } else if (!provider.includes('publicPrefixes') && !provider.includes('public:')) {
      api.log(`${PROVIDER}: not the shape sb new wrote; pass app.json storage.public to storageProvider({ …, public }) by hand, or servePublic keeps serving any key`);
    }
  } else {
    api.log(`${PROVIDER}: not found; pass app.json storage.public to storageProvider({ …, public }) where the app makes it`);
  }

  const specText = await readOrNull(api, 'app.json');
  if (specText === null) return;
  let spec;
  try {
    spec = JSON.parse(specText);
  } catch {
    api.log('app.json: not valid JSON; add "storage": { "public": [...] } once it is');
    return;
  }
  if (spec !== null && typeof spec === 'object' && 'storage' in spec) return;
  const serving = await servesPublic(api);
  if (serving.length === 0) {
    const next = addEmptyStorage(specText.replace(/\r\n/g, '\n'));
    if (next !== null) {
      await api.write('app.json', next);
      api.log('app.json: "storage": { "public": [] } (no code serves the bucket to anyone)');
    }
    return;
  }
  api.log(`app.json: servePublic is used in ${serving.join(', ')}; declare "storage": { "public": [...] } by hand with the key prefixes it serves, as narrow as possible. sb verify --strict refuses servePublic until then`);
}
