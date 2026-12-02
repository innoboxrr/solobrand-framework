import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec } from '../contracts.js';
import { memoryFileSystem } from '../engine/fs.js';
import { generateWith } from '../engine/generate.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { verifyWith } from './checks.js';
import { checkSchemaIdentifiers, judgeSchema, replaySchema, spanishWordIn } from './schema-english.js';
import { SPANISH_SCHEMA_WORDS } from './spanish-words.js';

/** An app migration file, the way the generator writes them. */
const migration = (name: string, up: string, extra = ''): string =>
  [
    extra,
    "import type { Migration, Schema } from '@solobrand/db';",
    '',
    'const migration: Migration = {',
    `  name: '${name}',`,
    '  up(schema: Schema): void {',
    up,
    '  },',
    '  down(schema: Schema): void {',
    "    schema.dropIfExists('this_is_never_read');",
    '  },',
    '};',
    '',
    'export default migration;',
    '',
  ].join('\n');

const judge = (files: Record<string, string>) => judgeSchema(replaySchema(files)).map((f) => [f.path, f.params['table'], f.params['identifier'], f.params['word']]);

const CREATE_RESERVAS = migration(
  '2026_01_01_100000_create_reservas',
  `    schema.create('reservas', (t) => {
      t.id();
      t.foreignId('cliente_id').constrained('clientes').index();
      t.datetime('fecha');
      t.money('total');
      t.text('notas').nullable();
      t.unique(['fecha', 'total'], 'reservas_fecha_unique');
      t.timestamps();
    });`,
);

describe('the schema is English (sb verify)', () => {
  it('a Spanish table, its columns and its named index fail, each with file, line, table and word', () => {
    const findings = judgeSchema(replaySchema({ 'database/migrations/2026_01_01_100000_create_reservas.ts': CREATE_RESERVAS }));
    expect(findings.map((f) => [f.kind, f.params['identifier'], f.params['word'], f.line])).toEqual([
      ['spanish_identifier', 'reservas', 'reservas', 7],
      ['spanish_identifier', 'cliente_id', 'cliente', 9],
      ['spanish_identifier', 'fecha', 'fecha', 10],
      ['spanish_identifier', 'notas', 'notas', 12],
      ['spanish_identifier', 'reservas_fecha_unique', 'reservas', 13],
    ]);
    expect(findings.every((f) => f.path === 'database/migrations/2026_01_01_100000_create_reservas.ts' && f.messageKey === 'generator.finding.spanish_identifier')).toBe(true);
    expect(findings[0]?.message).toContain('Table "reservas": "reservas" uses the Spanish word "reservas"');
    // `total` and `id` are English too: never flagged; the `down` is never read
    expect(findings.map((f) => f.params['identifier'])).not.toContain('total');
  });

  it('judges the final schema: a Spanish table dropped or renamed by a later migration passes', () => {
    const fixedByCopy = migration(
      '2026_02_01_000000_create_bookings',
      `    schema.create('bookings', (t) => {
      t.id();
      t.foreignId('customer_id');
      t.datetime('starts_at');
      t.money('total');
      t.text('notes').nullable();
    });
    schema.raw('INSERT INTO bookings (id, customer_id, starts_at, total, notes) SELECT id, cliente_id, fecha, total, notas FROM reservas');
    schema.drop('reservas');`,
    );
    expect(judge({ 'database/migrations/a.ts': CREATE_RESERVAS, 'database/migrations/b.ts': fixedByCopy })).toEqual([]);

    const fixedByRename = migration(
      '2026_02_01_000000_rename_reservas',
      `    schema.rename('reservas', 'bookings');
    schema.table('bookings', (t) => {
      t.renameColumn('cliente_id', 'customer_id');
      t.renameColumn('fecha', 'starts_at');
      t.dropColumn(['notas']);
      t.dropUnique('reservas_fecha_unique');
    });`,
    );
    expect(judge({ 'database/migrations/a.ts': CREATE_RESERVAS, 'database/migrations/b.ts': fixedByRename })).toEqual([]);
  });

  it('orders by migration name, not by file: a drop that runs before the create does not hide it', () => {
    const early = migration('2025_12_31_000000_drop_reservas', "    schema.dropIfExists('reservas');");
    expect(judge({ 'database/migrations/z.ts': early, 'database/migrations/a.ts': CREATE_RESERVAS }).map((r) => r[2])).toContain('reservas');
  });

  it('a Spanish table that survives fails even when another migration fixes something else', () => {
    const half = migration('2026_02_01_000000_fix_columns', "    schema.table('reservas', (t) => {\n      t.renameColumn('fecha', 'starts_at');\n    });");
    expect(judge({ 'database/migrations/a.ts': CREATE_RESERVAS, 'database/migrations/b.ts': half }).map((r) => r[2])).toEqual(['reservas', 'cliente_id', 'notas', 'reservas_fecha_unique']);
  });

  it('judges the columns an app adds to a framework table, not the framework table name', () => {
    const users = migration('2026_01_02_000000_add_phone', "    schema.table('users', (t) => {\n      t.string('telefono').nullable();\n      t.string('phone_verified_at');\n    });");
    expect(judge({ 'database/migrations/a.ts': users })).toEqual([['database/migrations/a.ts', 'users', 'telefono', 'telefono']]);
  });

  it('reads raw SQL: create table, add/rename/drop column, rename and drop table, create index', () => {
    const raw = migration(
      '2026_01_01_000000_raw',
      `    schema.raw(\`CREATE TABLE IF NOT EXISTS "pedidos" (
      id INTEGER PRIMARY KEY,
      "monto" INTEGER NOT NULL,
      status TEXT,
      CONSTRAINT pedidos_pk UNIQUE (id),
      FOREIGN KEY (id) REFERENCES users(id)
    )\`);
    schema.raw('ALTER TABLE orders ADD COLUMN direccion TEXT; CREATE UNIQUE INDEX idx_orders_precio ON orders (id)');
    schema.raw('CREATE TABLE carts (id INTEGER, label TEXT)');`,
    );
    expect(judge({ 'database/migrations/a.ts': raw }).map((r) => [r[1], r[2]])).toEqual([
      ['pedidos', 'pedidos'],
      ['pedidos', 'monto'],
      ['pedidos', 'pedidos_pk'],
      ['orders', 'direccion'],
      ['orders', 'idx_orders_precio'],
    ]);

    const fixed = migration(
      '2026_01_02_000000_raw_fix',
      "    schema.raw('ALTER TABLE pedidos RENAME TO purchases; ALTER TABLE purchases RENAME COLUMN monto TO amount; ALTER TABLE purchases DROP COLUMN status');\n    schema.raw('ALTER TABLE orders DROP COLUMN direccion; DROP INDEX IF EXISTS idx_orders_precio;');\n    schema.raw('DROP TABLE IF EXISTS carts');",
    );
    // the constraint name stays: renaming a table in SQLite keeps it
    expect(judge({ 'database/migrations/a.ts': raw, 'database/migrations/b.ts': fixed }).map((r) => [r[1], r[2]])).toEqual([['purchases', 'pedidos_pk']]);
  });

  it('scans plugin migrations (arrays of object literals, arrow ups) together with the app’s, in one order', () => {
    const plugin = `import type { Migration } from '@solobrand/db';
export const migrations: readonly Migration[] = [
  {
    name: '2026_01_01_000001_shop_create_cupones',
    up: (schema) => schema.create('shop_cupones', (t) => { t.id(); t.string('codigo'); }),
    down: (schema) => schema.drop('shop_cupones'),
  },
  {
    name: '2026_01_01_000002_shop_create_wishlists',
    async up(s) {
      s.create('shop_wishlists', function (table) {
        table.id();
        table.string('label');
      });
    },
  },
];
`;
    const appFix = migration('2026_03_01_000000_drop_old_coupons', "    schema.drop('shop_cupones');");
    expect(judge({ 'plugins/s.e.shop/migrations/index.ts': plugin }).map((r) => [r[0], r[2]])).toEqual([
      ['plugins/s.e.shop/migrations/index.ts', 'shop_cupones'],
      ['plugins/s.e.shop/migrations/index.ts', 'codigo'],
    ]);
    expect(judge({ 'plugins/s.e.shop/migrations/index.ts': plugin, 'database/migrations/x.ts': appFix })).toEqual([]);
  });

  it('`// sb-allow-identifier:` declares a proper noun, for the file that says it', () => {
    const named = migration(
      '2026_01_01_000000_create_branches',
      "    schema.create('branches', (t) => {\n      t.string('monterrey_tienda_code');\n      t.string('ciudad');\n    });",
      '// sb-allow-identifier: tienda, ciudad',
    );
    expect(judge({ 'database/migrations/a.ts': named })).toEqual([]);
    const other = migration('2026_01_02_000000_more', "    schema.table('branches', (t) => {\n      t.string('ciudad_label');\n    });");
    expect(judge({ 'database/migrations/a.ts': named, 'database/migrations/b.ts': other }).map((r) => r[2])).toEqual(['ciudad_label']);
    expect(spanishWordIn('Telefono', new Set(['telefono']))).toBeNull();
  });

  it('follows a drop in a loop: an inline array, a const array of the file, or forEach', () => {
    const files = (up: string, extra = '') => ({
      'database/migrations/a.ts': CREATE_RESERVAS,
      'database/migrations/b.ts': migration('2026_01_01_100001_create_clientes', "    schema.create('clientes', (t) => {\n      t.id();\n    });"),
      'database/migrations/c.ts': migration('2026_02_01_000000_drop_legacy', up, extra),
    });
    // the sb-app-1 shape: `for (const table of [...]) { schema.dropIfExists(table); }`
    expect(judge(files("    for (const table of [\n      'reservas',\n      'clientes',\n    ]) {\n      schema.dropIfExists(table);\n    }"))).toEqual([]);
    expect(judge(files('    for (const t of LEGACY) schema.drop(t);', "const LEGACY: readonly string[] = ['reservas', 'clientes'] as const;"))).toEqual([]);
    expect(judge(files('    LEGACY.forEach((name) => schema.dropIfExists(name));', "const LEGACY = ['reservas', 'clientes'];"))).toEqual([]);
    expect(judge(files("    ['reservas', 'clientes'].forEach(n => {\n      schema.dropIfExists(n);\n    });"))).toEqual([]);
    // only the names it lists: a table the loop leaves out is still judged
    expect(judge(files("    for (const table of ['clientes']) schema.dropIfExists(table);")).map((r) => r[2])).toEqual(['reservas', 'cliente_id', 'fecha', 'notas', 'reservas_fecha_unique']);
  });

  it('a drop it cannot follow makes what existed before it unverifiable (one advisory), never a pile of findings', () => {
    const dynamic = migration('2026_02_01_000000_drop_legacy', '    for (const t of legacyTables()) schema.dropIfExists(t);');
    const after = migration('2026_03_01_000000_create_pagos', "    schema.create('pagos', (t) => {\n      t.id();\n    });");
    const findings = judgeSchema(replaySchema({ 'database/migrations/a.ts': CREATE_RESERVAS, 'database/migrations/b.ts': dynamic, 'database/migrations/c.ts': after }));
    expect(findings.map((f) => [f.kind, f.path, f.params['count'] ?? f.params['identifier'], f.advisory ?? false])).toEqual([
      ['schema_unverifiable', 'database/migrations/b.ts', 5, true],
      // a table created after the drop is judged as always
      ['spanish_identifier', 'database/migrations/c.ts', 'pagos', false],
    ]);
    expect(findings[0]?.line).toBe(7);
    expect(findings[0]?.message).toContain('5 Spanish name(s)');
    // a non-literal array element, or a name declared twice, is not followed either
    const kinds = (up: string, extra = '') =>
      judgeSchema(replaySchema({ 'database/migrations/a.ts': CREATE_RESERVAS, 'database/migrations/b.ts': migration('2026_02_01_000000_x', up, extra) })).map((f) => f.kind);
    expect(kinds("    for (const t of ['reservas', other]) schema.drop(t);")).toEqual(['schema_unverifiable']);
    expect(kinds('    for (const t of L) schema.drop(t);', "const L = ['reservas'];\nfunction f() { const L = ['x']; return L; }")).toEqual(['schema_unverifiable']);
    // nothing Spanish before it: no advisory at all
    expect(judgeSchema(replaySchema({ 'database/migrations/b.ts': dynamic }))).toEqual([]);
  });

  it('a migration it cannot read is skipped, never a crash', () => {
    const weird = [
      "import { build } from './helpers.js';",
      'export default { name: makeName(), up: build };',
      "export const other = { name: '2026_01_01_000000_x', up: buildAll };",
      "export const broken = { name: '2026_01_01_000001_y', up(schema) { schema.create(tableName, (t) => { t.string('fecha'); }); schema.create('reservas' ",
    ].join('\n');
    expect(() => replaySchema({ 'database/migrations/weird.ts': weird })).not.toThrow();
    expect(judge({ 'database/migrations/weird.ts': weird, 'database/migrations/index.ts': "export const migrations = [a, b];\n" })).toEqual([]);
  });

  it('matches whole words, without case or accents, singular and regular plural', () => {
    for (const id of ['teléfono', 'Telefono', 'clienteId', 'direcciones', 'meses', 'CATEGORIAS', 'fecha_de_pago', 'año']) expect(spanishWordIn(id), id).not.toBeNull();
    // English schema words that look Spanish, or contain a Spanish word, pass
    const english = [
      'total', 'color', 'general', 'dental', 'real', 'media', 'final', 'plan', 'social', 'local', 'status', 'id', 'mess',
      'roles', 'order', 'orders', 'notes', 'note', 'price', 'prices', 'data', 'area', 'menu', 'persona', 'personas', 'agenda',
      'region', 'meta', 'name', 'address', 'state', 'country', 'created_at', 'updated_at', 'deleted_at', 'user_id', 'starts_at',
      'is_active', 'published', 'draft', 'amount', 'currency', 'customer', 'booking', 'table', 'tables', 'value', 'values',
      'catalog', 'store', 'team', 'member', 'invitation', 'coupon', 'review', 'wishlist', 'cart', 'carts', 'campaign', 'stocks',
      'plugin_states', 'sessions', 'personal_access_tokens', 'password_reset_tokens', 'casual', 'pesos', 'base', 'idea', 'radio',
      'doctor', 'hotel', 'animal', 'error', 'actor', 'capital', 'natural', 'central', 'piano', 'video', 'audio', 'auto', 'cargo',
    ];
    for (const id of english) expect(spanishWordIn(id), id).toBeNull();
    expect(SPANISH_SCHEMA_WORDS.size).toBeGreaterThanOrEqual(150);
  });
});

describe('through verify', () => {
  const spec: AppSpec = { app: 'shop', models: { Product: { fields: { name: 'string|max:60' } } } };
  const pluginJson = JSON.stringify({
    id: 's.e.shop',
    version: '1.0.0',
    name: { es: 's.e.shop', en: 's.e.shop' },
    description: { es: 's.e.shop', en: 's.e.shop' },
    publisher: 's',
    targets: { shop: '^1' },
    framework: `^${GENERATOR_VERSION.split('.').slice(0, 2).join('.')}`,
  });

  it('an English app verifies clean; a Spanish table in the app or a plugin is a finding; a later fix clears it', async () => {
    const fs = memoryFileSystem({
      'r/app.json': JSON.stringify(spec),
      'r/package.json': JSON.stringify({ name: 'shop', version: '1.0.0' }),
      'r/plugins/s.e.shop/plugin.json': pluginJson,
      'r/plugins/s.e.shop/migrations/index.ts': "export const migrations = [{ name: '2026_01_01_000001_shop_create_coupons', up: (schema) => schema.create('shop_coupons', (t) => { t.string('code'); }) }];\n",
      'r/database/migrations/2026_01_01_100000_create_products.ts': migration('2026_01_01_100000_create_products', "    schema.create('products', (t) => {\n      t.id();\n      t.string('name');\n    });"),
    });
    await generateWith(spec, fs, { root: 'r' }, []);
    expect(await fs.read(`r/${MANIFEST_PATH}`)).not.toBeNull();
    expect(await verifyWith(fs, 'r', [])).toEqual([]);

    await fs.write('r/database/migrations/2026_01_02_000000_create_clientes.ts', CREATE_RESERVAS.replace('2026_01_01_100000_create_reservas', '2026_01_02_000000_create_clientes'));
    await fs.write('r/plugins/s.e.shop/migrations/2026_01_03_000000_extra.ts', migration('2026_01_03_000000_shop_add_codigo', "    schema.table('shop_coupons', (t) => {\n      t.string('codigo_descuento');\n    });"));
    const found = await verifyWith(fs, 'r', []);
    expect(found.every((f) => f.kind === 'spanish_identifier')).toBe(true);
    expect(found.map((f) => [f.path, f.params['identifier']])).toEqual([
      ['database/migrations/2026_01_02_000000_create_clientes.ts', 'reservas'],
      ['database/migrations/2026_01_02_000000_create_clientes.ts', 'cliente_id'],
      ['database/migrations/2026_01_02_000000_create_clientes.ts', 'fecha'],
      ['database/migrations/2026_01_02_000000_create_clientes.ts', 'notas'],
      ['database/migrations/2026_01_02_000000_create_clientes.ts', 'reservas_fecha_unique'],
      ['plugins/s.e.shop/migrations/2026_01_03_000000_extra.ts', 'codigo_descuento'],
    ]);

    await fs.write('r/database/migrations/2026_01_04_000000_fix.ts', migration('2026_01_04_000000_fix', "    schema.dropIfExists('reservas');\n    schema.table('shop_coupons', (t) => {\n      t.renameColumn('codigo_descuento', 'discount_code');\n    });"));
    expect(await checkSchemaIdentifiers(fs, 'r')).toEqual([]);
    expect(await verifyWith(fs, 'r', [])).toEqual([]);
  });
});
