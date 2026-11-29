import type { ActionName, AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, key, q, render, type Lines } from './code.js';
import { typeRules } from './fields.js';
import { isOwned, isPublic, ROW_ACTIONS, type ModelInfo } from './info.js';

export const ACTION_CLASS: Readonly<Record<ActionName, string>> = {
  index: 'Index',
  show: 'Show',
  store: 'Store',
  update: 'Update',
  destroy: 'Destroy',
};

export const requestClass = (m: ModelInfo, action: ActionName): string => `${ACTION_CLASS[action]}${m.name}Request`;
export const requestPath = (m: ModelInfo, action: ActionName): string => `app/http/requests/${m.kebab}/${requestClass(m, action)}.ts`;

/** The rule set for store (all required unless nullable) or update (`sometimes`). */
function ruleLines(m: ModelInfo, action: 'store' | 'update', support: Set<string>): string[] {
  const out: string[] = [];
  const presence = (nullable: boolean, hasDefault = false): string[] => {
    if (nullable) return action === 'store' ? ['nullable'] : ['sometimes', 'nullable'];
    // A column with a default may be left out on store; when present it must be valid.
    return action === 'store' && !hasDefault ? ['required'] : ['sometimes', 'required'];
  };

  for (const b of m.belongsTo) {
    if (b.foreignKey === m.owner) continue;
    const pres = presence(false);
    if (b.relatedOwner !== null) {
      support.add('ownedBy');
      const opts = b.relatedSoftDeletes ? ', { softDeletes: true }' : '';
      out.push(`${key(b.foreignKey)}: [${[...pres, 'integer'].map(q).join(', ')}, ownedBy(ctx, ${q(b.table)}, ${q(b.relatedOwner)}${opts})],`);
    } else {
      out.push(`${key(b.foreignKey)}: ${q([...pres, 'integer', `exists:${b.table},id`].join('|'))},`);
    }
  }
  for (const f of m.fields) {
    if (f.readonly) continue; // written only by the server
    const rules = [...presence(f.nullable, f.default !== undefined), ...typeRules(f)];
    // `unique` on update would reject the row's own value: the DB constraint still holds.
    if (f.unique && action === 'store') rules.push(`unique:${m.table},${f.name}`);
    out.push(`${key(f.name)}: ${q(rules.join('|'))},`);
  }
  return out;
}

function hueco(name: string, body: readonly string[]): string[] {
  return [`// @hueco ${name}`, ...body, '// @fin-hueco'];
}

export function requestFile(_app: AppSpec, m: ModelInfo, action: ActionName): GeneratedFile {
  const cls = requestClass(m, action);
  const support = new Set<string>();
  const types = new Set<string>(['HttpContext']);
  const httpValues = new Set<string>(['FormRequest']);
  const isRow = ROW_ACTIONS.includes(action);
  const owned = isOwned(m, action);
  const event = m.events[action];
  // The owner filter is a db scope (SEC-004): ANDed outside every other condition, so no
  // orWhere or group in a hueco can widen it.
  const ownerWhere = owned ? `.ownedBy(${q(m.owner ?? '')}, user.id)` : '';
  const Attrs = `${m.name}Attrs`;

  // ── authorize(): one line ──────────────────────────────────────────
  let authorize: string;
  if (isPublic(m, action)) authorize = 'return true; // public in app.json';
  else if (isRow) {
    support.add('authorizeRecord');
    authorize = `return authorizeRecord(ctx, ${q(action)}, ${m.name});`;
  } else {
    support.add('allows');
    authorize = `return allows(ctx, ${q(action)}, ${m.name});`;
  }
  const authorizeSig = isPublic(m, action) ? 'override authorize(): boolean {' : 'override authorize(ctx: HttpContext): Promise<boolean> {';

  // ── rules() ────────────────────────────────────────────────────────
  let rules: Lines = [];
  if (action === 'store' || action === 'update') {
    types.add('RuleSet');
    const rl = ruleLines(m, action, support);
    const usesCtx = rl.some((l) => l.includes('ctx'));
    rules = [
      '',
      `  override rules(${usesCtx ? 'ctx: HttpContext' : ''}): RuleSet {`,
      '    return {',
      ...rl.map((l) => `      ${l}`),
      '    };',
      '  }',
    ];
  }

  // ── handle() ───────────────────────────────────────────────────────
  let needsDb = false;
  let needsUser = owned;
  let needsInput = false;
  let returnType: string;
  let pre: string[] = [];
  let main: string[] = [];
  let post: string[] = [];
  // The CRM contact comes from the row (app.json `contact`): `source` is the variable that holds it.
  const contactArg = (source: string): string => {
    if (m.contact === null) return '';
    const parts = (['name', 'email', 'phone'] as const).flatMap((p) => (m.contact?.[p] === undefined ? [] : [`${p}: ${q(m.contact[p] ?? '')}`]));
    return `, contactOf(${source}, { ${parts.join(', ')} })`;
  };
  const emitLine = (data: string, source = data): string | null => (event === undefined ? null : `await emit(ctx, ${q(event)}, ${data}${contactArg(source)});`);
  if (event !== undefined) support.add('emit');
  if (event !== undefined && m.contact !== null) support.add('contactOf');

  switch (action) {
    case 'index': {
      needsDb = true;
      support.add('pageOf');
      httpValues.add('respond');
      returnType = 'Response';
      // AUD-42: the owner scope and the soft-delete filter are skeleton, OUTSIDE the hueco, so they are
      // hashed: removing them is an `sb guard` finding. Hueco code is still trusted code (it can reassign
      // `query`); the generated owner tests (`sb test`) are what proves another user sees nothing.
      pre = ['let result: Response;', `let query = ${m.name}.query<${Attrs}>(db)${ownerWhere};`];
      if (m.softDeletes) pre.push("query = query.whereNull('deleted_at');");
      main = [];
      const [first, ...rest] = m.searchable;
      if (first !== undefined) {
        support.add('searchOf');
        // every searchable field, in ONE group, inside the owner scope
        const cond =
          rest.length === 0
            ? `query.where(${q(first)}, 'like', search)`
            : `query.where((g) => g.where(${q(first)}, 'like', search)${rest.map((f) => `.orWhere(${q(f)}, 'like', search)`).join('')})`;
        main.push('const search = searchOf(ctx);', `if (search !== null) query = ${cond};`);
      }
      main.push(
        'const { page, perPage } = pageOf(ctx);',
        "const found = await query.orderBy('id', 'desc').paginate(page, perPage);",
        `result = respond(found.data.map((row) => new ${m.name}(row).toJSON()), 200, { meta: found.meta });`,
      );
      post = [];
      break;
    }
    case 'show': {
      support.add('findRecord');
      returnType = 'Record<string, unknown>';
      needsUser = false;
      pre = ['let result: Record<string, unknown>;'];
      main = [`const row = await findRecord<${Attrs}>(ctx, ${m.name});`, `result = new ${m.name}(row).toJSON();`];
      post = [emitLine('result')].filter((l): l is string => l !== null);
      break;
    }
    case 'store': {
      needsDb = true;
      needsInput = true;
      support.add('pick');
      support.add('now');
      returnType = 'Record<string, unknown>';
      pre = [`let data = pick<${Attrs}>(input, ${m.name}.fillable);`, 'let result: Record<string, unknown>;'];
      const owner = m.owner !== null ? `${key(m.owner)}: userOf(ctx).id, ` : '';
      if (m.owner !== null) {
        support.add('userOf');
        needsUser = false;
      }
      main = [
        'const at = now(ctx);',
        `const id = await ${m.name}.query<${Attrs}>(db).insert({ ...data, ${owner}created_at: at, updated_at: at });`,
        `const row = await ${m.name}.query<${Attrs}>(db).where('id', id).firstOrFail();`,
        `result = new ${m.name}(row).toJSON();`,
      ];
      post = [emitLine('result')].filter((l): l is string => l !== null);
      break;
    }
    case 'update': {
      needsDb = true;
      needsInput = true;
      support.add('findRecord');
      support.add('pick');
      support.add('now');
      returnType = 'Record<string, unknown>';
      pre = [
        `const current = await findRecord<${Attrs}>(ctx, ${m.name});`,
        `let data = pick<${Attrs}>(input, ${m.name}.fillable);`,
        'let result: Record<string, unknown>;',
      ];
      main = [
        `await ${m.name}.query<${Attrs}>(db).where('id', current.id)${ownerWhere}.update({ ...data, updated_at: now(ctx) });`,
        `const row = await ${m.name}.query<${Attrs}>(db).where('id', current.id).firstOrFail();`,
        `result = new ${m.name}(row).toJSON();`,
      ];
      post = [emitLine('result')].filter((l): l is string => l !== null);
      break;
    }
    case 'destroy': {
      needsDb = true;
      support.add('findRecord');
      returnType = 'Response';
      pre = [`const current = await findRecord<${Attrs}>(ctx, ${m.name});`];
      const target = `${m.name}.query<${Attrs}>(db).where('id', current.id)${ownerWhere}`;
      if (m.softDeletes) {
        support.add('now');
        main = [`await ${target}.update({ deleted_at: now(ctx) });`];
      } else {
        main = [`await ${target}.delete();`];
      }
      post = [emitLine('{ id: current.id }', 'current')].filter((l): l is string => l !== null);
      break;
    }
  }
  if (needsUser) support.add('userOf');

  const handleSig = `override async handle(ctx: HttpContext${needsInput ? ', input: Readonly<Record<string, unknown>>' : ''}): Promise<${returnType}> {`;
  const setup: string[] = [];
  if (needsDb) setup.push('const db = ctx.container.make(dbTokens.database);');
  if (needsUser) setup.push('const user = userOf(ctx);');
  const ret = action === 'destroy' ? 'return new Response(null, { status: 204 });' : 'return result;';
  const handle: Lines = [
    '',
    `  ${handleSig}`,
    ...[
      ...setup,
      ...pre,
      ...hueco(`${action}.before`, []),
      ...hueco(`${action}.handle`, main),
      ...hueco(`${action}.after`, []),
      ...post,
      ret,
    ].map((l) => `    ${l}`),
    '  }',
  ];

  const lines: Lines = [
    GENERATED_HEADER,
    needsDb ? "import { dbTokens } from '@solobrand/db';" : null,
    importLine('@solobrand/http', [...httpValues], [...types].filter((t) => t !== 'RuleSet')),
    types.has('RuleSet') ? "import type { RuleSet } from '@solobrand/validation';" : null,
    importLine(`../../../models/${m.name}.js`, [m.name], [Attrs]),
    importLine('../../support.js', [...support]),
    '',
    `export class ${cls} extends FormRequest {`,
    action === 'store' ? '  override readonly status = 201;' : null,
    action === 'store' ? '' : null,
    `  ${authorizeSig}`,
    `    ${authorize}`,
    '  }',
    ...rules,
    ...handle,
    '}',
  ];
  return { path: requestPath(m, action), contents: render(lines), kind: 'generated', generator: 'request' };
}
