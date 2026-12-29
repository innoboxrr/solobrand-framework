import type { ActionName, AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, key, q, render, type Lines } from './code.js';
import { allModels, isGranted, isOwned, isPublic, ROW_ACTIONS, type ModelInfo } from './info.js';
import { API_PREFIX } from './routes.js';
import { invalidLiteral, sampleLiteral } from './samples.js';
import { factoryName } from './factory.js';

interface Ctx {
  readonly models: ReadonlyMap<string, ModelInfo>;
  readonly factories: Set<string>;
}

/**
 * Lines that create a `model` row owned by `who` (its parents first), named
 * `<who><Model>`. Returns the variable name.
 */
function createChain(c: Ctx, model: ModelInfo, who: 'alice' | 'bob', out: string[], made: Map<string, string>): string {
  const memo = `${who}:${model.name}`;
  const existing = made.get(memo);
  if (existing !== undefined) return existing;
  const overrides: string[] = [];
  if (model.owner !== null) overrides.push(`${key(model.owner)}: ${who}.id`);
  for (const b of model.belongsTo) {
    if (b.foreignKey === model.owner) continue;
    if (!b.hasModel) {
      overrides.push(`${key(b.foreignKey)}: ${who}.id`);
      continue;
    }
    const parent = c.models.get(b.model);
    if (!parent || parent.name === model.name) continue;
    overrides.push(`${key(b.foreignKey)}: ${createChain(c, parent, who, out, made)}.id`);
  }
  const v = `${who}${model.name}`;
  c.factories.add(model.name);
  out.push(`const ${v} = await ${factoryName(model)}.create(t.db${overrides.length > 0 ? `, { ${overrides.join(', ')} }` : ''});`);
  made.set(memo, v);
  return v;
}

function payloadFor(c: Ctx, m: ModelInfo, who: 'alice' | 'bob', out: string[], made: Map<string, string>): string {
  const props: string[] = [];
  for (const b of m.belongsTo) {
    if (b.foreignKey === m.owner) continue;
    const parent = b.hasModel ? c.models.get(b.model) : undefined;
    if (!b.hasModel) props.push(`${key(b.foreignKey)}: ${who}.id`);
    else if (parent) props.push(`${key(b.foreignKey)}: ${createChain(c, parent, who, out, made)}.id`);
  }
  for (const f of m.fields) if (!f.readonly) props.push(`${key(f.name)}: ${sampleLiteral(f)}`);
  return `{ ${props.join(', ')} }`;
}

const has = (m: ModelInfo, a: ActionName): boolean => m.actions.includes(a);
/** Granted to a signed-in user with a session (sessions carry every scope). */
const sessionCan = (m: ModelInfo, a: ActionName): boolean => has(m, a) && isGranted(m, a);

export function testFile(app: AppSpec, m: ModelInfo): GeneratedFile {
  const c: Ctx = { models: new Map(allModels(app).map((x) => [x.name, x])), factories: new Set() };
  const path = `${API_PREFIX}/${m.resource}`;
  const setup: string[] = [];
  const made = new Map<string, string>();
  const alicePayload = payloadFor(c, m, 'alice', setup, made);
  const viaStore = sessionCan(m, 'store');
  const needsRow = !viaStore && m.actions.some((a) => ROW_ACTIONS.includes(a) || a === 'index');
  const rowVar = needsRow ? createChain(c, m, 'alice', setup, made) : null;
  const usesBob = m.owner !== null || m.belongsTo.some((b) => b.relatedOwner !== null);

  const blocks: Lines[] = [];
  const its: { title: string; body: readonly string[] }[] = [];
  // Bodies may start with a `= await setup();` line; the real one is computed from what the body uses.
  const it = (title: string, body: readonly string[]): void => {
    its.push({ title, body: body.filter((l) => !l.endsWith('= await setup();')) });
  };
  const createAs = (client: string): string[] =>
    viaStore
      ? [
          `const created = await ${client}.request(PATH, { method: 'POST', json: payload });`,
          'expect(created.status).toBe(201);',
          'const { data } = await created.json<{ data: { id: number } }>();',
          'const id = data.id;',
        ]
      : [`const id = ${rowVar ?? 'NaN'}.id;`];

  // guest → 401 on everything behind auth
  const guarded = m.actions.filter((a) => !isPublic(m, a));
  if (guarded.length > 0) {
    const reqs = guarded.map((a) => {
      const url = ROW_ACTIONS.includes(a) ? '`${PATH}/1`' : 'PATH';
      const init = a === 'store' ? ", { method: 'POST', json: {} }" : a === 'update' ? ", { method: 'PATCH', json: {} }" : a === 'destroy' ? ", { method: 'DELETE' }" : '';
      return `expect((await t.request(${url}${init})).status).toBe(401); // ${a}`;
    });
    it('a guest gets 401', ['const { t } = await setup();', ...reqs]);
  }

  // public actions answer a guest
  const publicActions = m.actions.filter((a) => isPublic(m, a) && (a === 'index' || a === 'show'));
  if (publicActions.length > 0) {
    it('a guest may call the public actions', [
      'const { t, alice, payload } = await setup();',
      ...(viaStore ? ['const as = await signIn(t, alice);', ...createAs('as')] : createAs('t')),
      ...(publicActions.includes('index') ? ['expect((await t.anotherClient().request(PATH)).status).toBe(200);'] : []),
      ...(publicActions.includes('show') ? ['expect((await t.anotherClient().request(`${PATH}/${id}`)).status).toBe(200);'] : []),
    ]);
  }

  // CRUD happy path
  const crud: string[] = ['const { t, alice, payload } = await setup();', 'const as = await signIn(t, alice);', ...createAs('as')];
  if (sessionCan(m, 'show')) {
    crud.push('const shown = await as.request(`${PATH}/${id}`);', 'expect(shown.status).toBe(200);', 'expect((await shown.json<{ data: { id: number } }>()).data.id).toBe(id);');
  }
  if (sessionCan(m, 'index')) {
    crud.push(
      'const listed = await as.request(PATH);',
      'expect(listed.status).toBe(200);',
      'expect((await listed.json<{ data: { id: number }[] }>()).data.map((r) => r.id)).toContain(id);',
    );
  }
  const changeField = m.fields.find((f) => sampleLiteral(f, 1) !== sampleLiteral(f, 0) && !f.hidden && !f.readonly);
  if (sessionCan(m, 'update') && changeField) {
    const v = sampleLiteral(changeField, 1);
    crud.push(
      `const updated = await as.request(\`\${PATH}/\${id}\`, { method: 'PATCH', json: { ${key(changeField.name)}: ${v} } });`,
      'expect(updated.status).toBe(200);',
      `expect((await updated.json<{ data: Record<string, unknown> }>()).data[${q(changeField.name)}]).toEqual(${v});`,
    );
  }
  if (sessionCan(m, 'destroy')) {
    crud.push("expect((await as.request(`${PATH}/${id}`, { method: 'DELETE' })).status).toBe(204);");
    if (sessionCan(m, 'show')) crud.push('expect((await as.request(`${PATH}/${id}`)).status).toBe(404);');
  }
  const steps = m.actions.filter((a) => sessionCan(m, a));
  if (crud.length > 4 || viaStore) it(`signed-in happy path: ${steps.join(', ')}`, crud);

  // validation
  if (viaStore) {
    const required = [
      ...m.belongsTo.filter((b) => b.foreignKey !== m.owner).map((b) => b.foreignKey),
      ...m.fields.filter((f) => !f.nullable && f.default === undefined && !f.readonly).map((f) => f.name),
    ];
    const body: string[] = ['const { t, alice, payload } = await setup();', 'const as = await signIn(t, alice);'];
    if (required.length > 0) {
      body.push(
        "const empty = await as.request(PATH, { method: 'POST', json: {} });",
        'expect(empty.status).toBe(422);',
        'const { errors } = await empty.json<{ errors: Record<string, string[]> }>();',
        `expect(Object.keys(errors)).toEqual(expect.arrayContaining(${`[${required.map(q).join(', ')}]`}));`,
      );
    }
    const bad = m.fields.filter((f) => !f.readonly).map((f) => ({ f, v: invalidLiteral(f) })).find((x) => x.v !== null);
    if (bad && bad.v !== null) {
      body.push(
        `const invalid = await as.request(PATH, { method: 'POST', json: { ...payload, ${key(bad.f.name)}: ${bad.v} } });`,
        'expect(invalid.status).toBe(422);',
        `expect(Object.keys((await invalid.json<{ errors: Record<string, string[]> }>()).errors)).toContain(${q(bad.f.name)});`,
      );
    }
    if (body.length > 2) it('invalid input gets 422 with the fields at fault', body);
  }

  // ownership
  if (m.owner !== null) {
    const owned = m.actions.filter((a) => isOwned(m, a));
    const lines: string[] = ['const { t, alice, bob, payload } = await setup();', 'const as = await signIn(t, alice);', ...createAs('as'), 'const other = await signIn(t.anotherClient(), bob);'];
    if (owned.includes('show')) lines.push('expect((await other.request(`${PATH}/${id}`)).status).toBe(404);');
    if (owned.includes('update')) lines.push("expect((await other.request(`${PATH}/${id}`, { method: 'PATCH', json: {} })).status).toBe(404);");
    if (owned.includes('destroy')) lines.push("expect((await other.request(`${PATH}/${id}`, { method: 'DELETE' })).status).toBe(404);");
    if (owned.includes('index')) {
      lines.push(
        'const theirs = await other.request(PATH);',
        'expect(theirs.status).toBe(200);',
        'expect((await theirs.json<{ data: { id: number }[] }>()).data.map((r) => r.id)).not.toContain(id);',
      );
    }
    if (lines.length > 3) it('another user gets 404 and never sees the row', lines);

    if (viaStore) {
      it(`${m.owner} comes from the session, never from the input`, [
        'const { t, alice, bob, payload } = await setup();',
        `const created = await (await signIn(t, alice)).request(PATH, { method: 'POST', json: { ...payload, ${key(m.owner)}: bob.id } });`,
        'expect(created.status).toBe(201);',
        'const { data } = await created.json<{ data: { id: number } }>();',
        `const row = await t.db.first<{ ${key(m.owner)}: number }>(${q(`select ${m.owner} from ${m.table} where id = ?`)}, [data.id]);`,
        `expect(row?.${m.owner}).toBe(alice.id);`,
      ]);
    }
  }

  // ?q= searches every searchable field, never outside the owner scope (SEC-004)
  if (m.owner !== null && sessionCan(m, 'index') && isOwned(m, 'index') && m.searchable.length > 0) {
    const rowFor = (who: 'alice' | 'bob', values: Record<string, string>): string => {
      const o: string[] = [`${key(m.owner ?? '')}: ${who}.id`];
      for (const b of m.belongsTo) {
        if (b.foreignKey === m.owner) continue;
        const parent = b.hasModel ? c.models.get(b.model) : undefined;
        if (!b.hasModel) o.push(`${key(b.foreignKey)}: ${who}.id`);
        else if (parent) o.push(`${key(b.foreignKey)}: ${createChain(c, parent, who, setup, made)}.id`);
      }
      for (const [f, v] of Object.entries(values)) o.push(`${key(f)}: ${q(v)}`);
      return `await ${factoryName(m)}.create(t.db, { ${o.join(', ')} })`;
    };
    c.factories.add(m.name);
    const first = m.searchable[0] ?? '';
    const last = m.searchable[m.searchable.length - 1] ?? '';
    const body = [
      `const mine = ${rowFor('alice', { [first]: 'needle-a' })};`,
      ...(last !== first ? [`const mineToo = ${rowFor('alice', { [last]: 'needle-b' })};`] : []),
      `const theirs = ${rowFor('bob', { [first]: 'needle-c', [last]: 'needle-d' })};`,
      "const res = await (await signIn(t, alice)).request(`${PATH}?q=needle`);",
      'expect(res.status).toBe(200);',
      'const ids = (await res.json<{ data: { id: number }[] }>()).data.map((r) => r.id);',
      'expect(ids).toContain(mine.id);',
      ...(last !== first ? ['expect(ids).toContain(mineToo.id);'] : []),
      'expect(ids).not.toContain(theirs.id);',
    ];
    it(`?q= searches ${m.searchable.join(', ')} and never returns another user's rows`, body);
  }

  // a foreign key must point at a row the user owns
  const ownedParents = viaStore ? m.belongsTo.filter((b) => b.foreignKey !== m.owner && b.hasModel && b.relatedOwner !== null) : [];
  for (const b of ownedParents) {
    const parent = c.models.get(b.model);
    if (!parent) continue;
    const bobVar = createChain(c, parent, 'bob', setup, made);
    it(`${b.foreignKey} must be a ${b.model} of the same user`, [
      `const { t, alice, payload, ${bobVar} } = await setup();`,
      `const res = await (await signIn(t, alice)).request(PATH, { method: 'POST', json: { ...payload, ${key(b.foreignKey)}: ${bobVar}.id } });`,
      'expect(res.status).toBe(422);',
      `expect(Object.keys((await res.json<{ errors: Record<string, string[]> }>()).errors)).toContain(${q(b.foreignKey)});`,
    ]);
  }

  // token scopes: a real token with the scope passes; one with another declared scope gets 403
  const declared = app.auth?.api_tokens ? app.auth.api_tokens.scopes : [];
  for (const a of m.actions) {
    const scope = m.scopes[a];
    if (scope === undefined || isPublic(m, a) || ROW_ACTIONS.includes(a)) continue;
    const init = a === 'store' ? "method: 'POST', json: payload, " : '';
    // With a key nobody is there to approve: what waits for a person is asked for at the app's MCP.
    const waits = a === 'store' && (m.spec.policy?.approval?.store !== 'none' || !m.actions.includes('destroy'));
    const okStatus = waits ? 403 : a === 'store' ? 201 : 200;
    const other = declared.find((d) => d !== scope);
    it(waits ? `${a} waits for a person: an API token is refused, whatever its scope` : `${a} needs the ${scope} scope on an API token`, [
      'const { t, alice, payload } = await setup();',
      `const allowed = await tokenFor(t, alice, [${q(scope)}]);`,
      `expect((await t.anotherClient().request(PATH, { ${init}headers: { authorization: \`Bearer \${allowed}\` } })).status).toBe(${okStatus});`,
      ...(other === undefined
        ? []
        : [
            `const without = await tokenFor(t, alice, [${q(other)}]);`,
            `expect((await t.anotherClient().request(PATH, { ${init}headers: { authorization: \`Bearer \${without}\` } })).status).toBe(403);`,
          ]),
    ]);
  }

  // denied by default
  const denied = m.actions.filter((a) => !isGranted(m, a) && !ROW_ACTIONS.includes(a));
  if (denied.length > 0) {
    it('actions app.json does not grant are denied', [
      'const { t, alice, payload } = await setup();',
      'const as = await signIn(t, alice);',
      ...denied.map((a) => `expect((await as.request(PATH${a === 'store' ? ", { method: 'POST', json: payload }" : ''})).status).toBe(403); // ${a}`),
    ]);
  }

  const returned = ['t', 'alice', ...(usesBob ? ['bob'] : []), ...made.values(), 'payload'];
  for (const { title, body } of its) {
    const text = body.join('\n');
    const names = returned.filter((n) => new RegExp(`\\b${n}\\b`).test(text));
    blocks.push(['', `  it(${q(title)}, async () => {`, `    const { ${names.join(', ')} } = await setup();`, ...body.map((l) => (l === '' ? '' : `    ${l}`)), '  });']);
  }
  const imports = [...c.factories].sort().map((f) => {
    const fm = c.models.get(f);
    return fm ? `import { ${factoryName(fm)} } from ${q(`../database/factories/${factoryName(fm)}.js`)};` : null;
  });

  const lines: Lines = [
    GENERATED_HEADER,
    "import { describe, expect, it } from 'vitest';",
    ...imports,
    importLine('./support.js', ['createUser', 'makeApp', ...['signIn', 'tokenFor'].filter((h) => blocks.some((b) => JSON.stringify(b).includes(`${h}(`)))]),
    '',
    `const PATH = ${q(path)};`,
    '',
    'async function setup() {',
    '  const t = await makeApp();',
    "  const alice = await createUser(t, 'alice@example.com');",
    usesBob ? "  const bob = await createUser(t, 'bob@example.com');" : null,
    ...setup.map((l) => `  ${l}`),
    `  const payload = ${alicePayload};`,
    `  return { ${returned.join(', ')} };`,
    '}',
    '',
    `describe(${q(m.name)}, () => {`,
    ...blocks.flatMap((b, i) => (i === 0 ? b.slice(1) : b)),
    '});',
  ];
  return { path: `tests/${m.kebab}.test.ts`, contents: render(lines), kind: 'generated', generator: 'test' };
}
