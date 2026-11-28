/**
 * The files `sb make:*` writes. Deterministic (same name, same bytes; the
 * migration's clock is injected), marked `// @a-mano` so `sb audit` knows a
 * person wrote them, with huecos where the code goes.
 */
import { camel, kebab, plural, snake } from './naming.js';

const MARK = (cmd: string): string => `// @a-mano: written by \`sb ${cmd}\`; this file is yours.`;

const lines = (...l: readonly string[]): string => `${l.join('\n')}\n`;

export function modelTemplate(name: string): string {
  const table = plural(snake(name));
  return lines(
    MARK('make:model'),
    "import { Model, type Cast } from '@solobrand/db';",
    '',
    `export type ${name}Attrs = {`,
    '  readonly id: number;',
    '  // @hueco attributes',
    '  // @fin-hueco',
    '  readonly created_at: Date;',
    '  readonly updated_at: Date;',
    '};',
    '',
    `export class ${name} extends Model<${name}Attrs> {`,
    '  /** The gate subject name its policy is registered under. */',
    `  static readonly subject = '${name}';`,
    `  static override table = '${table}';`,
    '  static override fillable: readonly string[] = [];',
    '  static override hidden: readonly string[] = [];',
    '  static override casts: Readonly<Record<string, Cast>> = {};',
    '',
    '  // @hueco methods',
    '  // @fin-hueco',
    '}',
  );
}

export function requestTemplate(name: string): string {
  return lines(
    MARK('make:request'),
    "import { FormRequest, type HttpContext } from '@solobrand/http';",
    "import type { RuleSet } from '@solobrand/validation';",
    '',
    `export class ${name} extends FormRequest<Record<string, unknown>> {`,
    '  /** Deny by default: say who may call this. */',
    '  override authorize(_ctx: HttpContext): boolean | Promise<boolean> {',
    '    // @hueco authorize',
    '    return false;',
    '    // @fin-hueco',
    '  }',
    '',
    '  override rules(): RuleSet {',
    '    return {',
    '      // @hueco rules',
    '      // @fin-hueco',
    '    };',
    '  }',
    '',
    '  override async handle(_ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {',
    '    // @hueco handle',
    '    return { ...input };',
    '    // @fin-hueco',
    '  }',
    '}',
  );
}

export function policyTemplate(name: string, subject: string): string {
  return lines(
    MARK('make:policy'),
    "import type { Policy } from '@solobrand/auth';",
    '',
    `/** What the gate passes for ${subject}: the row for show/update/destroy, nothing for index/store. */`,
    `export type ${subject}Subject = Readonly<Record<string, unknown>>;`,
    '',
    '/**',
    ' * Deny by default: an ability not listed here is refused. For example:',
    ' *   update: (user, row) => row.user_id === user.id,',
    ` * Register it in app/policies/index.ts: gate.policy('${subject}', ${name}).`,
    ' */',
    `export const ${name}: Policy<${subject}Subject> = {`,
    '  // @hueco abilities',
    '  // @fin-hueco',
    '};',
  );
}

/** `create_flights` → schema.create; `add_x_to_flights` → schema.table; anything else → empty up/down. */
export function migrationTemplate(fullName: string, name: string): string {
  const create = /^create_([a-z0-9_]+?)(?:_table)?$/.exec(name);
  const alter = /^(?:add|drop|change|remove|rename)_[a-z0-9_]+_(?:to|from|in|on)_([a-z0-9_]+?)(?:_table)?$/.exec(name);
  let up: string[];
  let down: string[];
  if (create) {
    const table = create[1] ?? name;
    up = [`    schema.create('${table}', (t) => {`, '      t.id();', '      // @hueco columns', '      // @fin-hueco', '      t.timestamps();', '    });'];
    down = [`    schema.dropIfExists('${table}');`];
  } else if (alter) {
    const table = alter[1] ?? name;
    up = [`    schema.table('${table}', (t) => {`, '      // @hueco up', '      // @fin-hueco', '      void t;', '    });'];
    down = [`    schema.table('${table}', (t) => {`, '      // @hueco down', '      // @fin-hueco', '      void t;', '    });'];
  } else {
    up = ['    // @hueco up', '    // @fin-hueco', '    void schema;'];
    down = ['    // @hueco down', '    // @fin-hueco', '    void schema;'];
  }
  return lines(
    MARK('make:migration'),
    "import type { Migration, Schema } from '@solobrand/db';",
    '',
    'const migration: Migration = {',
    `  name: '${fullName}',`,
    '  up(schema: Schema): void {',
    ...up,
    '  },',
    '  down(schema: Schema): void {',
    ...down,
    '  },',
    '};',
    '',
    'export default migration;',
  );
}

export function providerTemplate(name: string): string {
  const id = kebab(name.replace(/ServiceProvider$|Provider$/, '')) || kebab(name);
  return lines(
    MARK('make:provider'),
    "import type { Application, ServiceProvider } from '@solobrand/core';",
    '',
    '/** Bind your services in register(); use what others bound in boot(). */',
    `export class ${name} implements ServiceProvider {`,
    `  readonly name = '${id}';`,
    '',
    '  register(app: Application): void {',
    '    // @hueco register',
    '    // @fin-hueco',
    '    void app;',
    '  }',
    '',
    '  boot(app: Application): void {',
    '    // @hueco boot',
    '    // @fin-hueco',
    '    void app;',
    '  }',
    '}',
  );
}

export function middlewareTemplate(name: string): string {
  return lines(
    MARK('make:middleware'),
    "import type { Middleware } from '@solobrand/http';",
    '',
    `/** Use it by name on a route: .middleware('${kebab(name)}'). */`,
    `export const ${camel(name)}: Middleware = async (ctx, next) => {`,
    '  // @hueco before',
    '  // @fin-hueco',
    '  const response = await next();',
    '  // @hueco after',
    '  // @fin-hueco',
    '  void ctx;',
    '  return response;',
    '};',
  );
}

export function testTemplate(name: string): string {
  return lines(
    MARK('make:test'),
    "import { describe, expect, it } from 'vitest';",
    "import { makeApp } from './support.js';",
    '',
    `describe('${name}', () => {`,
    "  it('answers', async () => {",
    '    const t = await makeApp();',
    '    // @hueco test',
    "    expect((await t.request('/api/health')).status).toBe(200);",
    '    // @fin-hueco',
    '  });',
    '});',
  );
}
