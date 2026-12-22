import { describe, expect, it } from 'vitest';
import { definePlugins } from './compose.js';
import type { PluginManifest, ThemeManifest } from './manifest.js';
import { frameworkFits, resolvePlugins } from './resolve.js';

const ctx = { app: 'ecommerce', appVersion: '1.2.0', framework: '0.1.4' };

export function plugin(id: string, patch: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id,
    version: '1.0.0',
    name: { es: id, en: id },
    description: { es: id, en: id },
    publisher: 'solobrand',
    targets: { ecommerce: '^1.0' },
    framework: '^0.1',
    requires: {},
    permissions: [],
    settings: {},
    services: [],
    events: { emits: [], listens: [] },
    provides: {},
    consumes: {},
    ...patch,
  };
}

const theme = (id: string, patch: Partial<ThemeManifest> = {}): ThemeManifest => ({
  id,
  version: '1.0.0',
  name: { es: id, en: id },
  description: { es: id, en: id },
  publisher: 'solobrand',
  targets: { ecommerce: '^1' },
  framework: '^0.1',
  ...patch,
});

const keys = (r: { issues: readonly { key: string }[] }) => r.issues.map((i) => i.key);

describe('resolvePlugins', () => {
  it('0.x: a plugin written for 0.1 fits 0.2, whose plugin contract is 0.1.71 (P6, 0.2.2)', () => {
    expect(frameworkFits('0.2.1', '^0.1.13')).toBe(true);
    expect(frameworkFits('0.2.1', '^0.1')).toBe(true);
    expect(frameworkFits('0.2.0', '>=0.1.13 <0.2.0')).toBe(true);
    // A range that 0.1.71 itself does not meet, a line that is not listed, a prerelease: no.
    expect(frameworkFits('0.2.1', '^0.1.80')).toBe(false);
    expect(frameworkFits('0.3.0', '^0.1.13')).toBe(false);
    expect(frameworkFits('0.2.1-beta.1', '^0.1.13')).toBe(false);
    // What fits directly still does.
    expect(frameworkFits('0.2.1', '^0.2.0')).toBe(true);
    expect(frameworkFits('0.1.4', '^0.2.0')).toBe(false);
    expect(resolvePlugins([plugin('a.one', { framework: '^0.1.13' })], [], { app: 'ecommerce', appVersion: '1.0.0', framework: '0.2.1' }).ok).toBe(true);
  });

  it('orders every plugin after what it requires, by id among equals', () => {
    const r = resolvePlugins(
      [plugin('s.e.cupones', { requires: { 's.e.pedidos': '^1' } }), plugin('s.e.pedidos', { requires: { 's.e.catalogo': '^1' } }), plugin('s.e.catalogo'), plugin('s.e.blog')],
      [theme('s.e.aurora')],
      ctx,
    );
    expect(r.ok).toBe(true);
    expect(r.order).toEqual(['s.e.blog', 's.e.catalogo', 's.e.pedidos', 's.e.cupones']);
  });

  it('says when a plugin or theme is for another app or version', () => {
    const r = resolvePlugins([plugin('s.e.a', { targets: { inmobiliaria: '^1' } }), plugin('s.e.b', { targets: { ecommerce: '^2' } }), plugin('s.e.c', { framework: '^0.2' })], [theme('s.e.t', { targets: { blog: '*' } })], ctx);
    expect(keys(r)).toEqual(['plugins.resolve.wrong_app', 'plugins.resolve.app_version', 'plugins.resolve.framework_version', 'plugins.resolve.wrong_app']);
  });

  it('missing, wrong version, duplicate and cycle', () => {
    const r = resolvePlugins(
      [
        plugin('s.e.a', { requires: { 's.e.zzz': '^1' } }),
        plugin('s.e.b', { requires: { 's.e.c': '^2' } }),
        plugin('s.e.c'),
        plugin('s.e.x', { requires: { 's.e.y': '*' } }),
        plugin('s.e.y', { requires: { 's.e.x': '*' } }),
      ],
      [theme('s.e.c')],
      ctx,
    );
    expect(keys(r)).toEqual(['plugins.resolve.duplicate', 'plugins.resolve.missing', 'plugins.resolve.version', 'plugins.resolve.cycle']);
    expect(r.order).toEqual(['s.e.a', 's.e.c', 's.e.b']);
  });
});

describe('definePlugins', () => {
  const json = (m: PluginManifest) => JSON.parse(JSON.stringify(m)) as unknown;
  const migration = (name: string) => ({ name, up: () => {}, down: () => {} });

  it('builds the set: order, entries, migrations with the states table first', () => {
    const entry = { routes: () => {} };
    const set = definePlugins({
      context: ctx,
      plugins: [
        { manifest: json(plugin('s.e.cupones', { requires: { 's.e.tarjetas-regalo': '^1' } })), app: entry, migrations: [migration('2026_12_01_100000_cupones_create_cupones_table')] },
        { manifest: json(plugin('s.e.tarjetas-regalo')), migrations: [migration('2026_12_01_090000_tarjetas_regalo_create_cards_table')] },
      ],
      themes: [{ manifest: json(theme('s.e.aurora') as unknown as PluginManifest) }],
    });
    expect(set.plugins.map((p) => p.id)).toEqual(['s.e.tarjetas-regalo', 's.e.cupones']);
    expect(set.themes.map((t) => t.id)).toEqual(['s.e.aurora']);
    expect(set.entries.get('s.e.cupones')).toBe(entry);
    expect(set.entries.has('s.e.tarjetas-regalo')).toBe(false);
    expect(set.migrations.map((m) => m.name)).toEqual([
      '0001_01_01_000100_create_plugin_states_table',
      '2026_12_01_090000_tarjetas_regalo_create_cards_table',
      '2026_12_01_100000_cupones_create_cupones_table',
    ]);
  });

  it('fails the boot on a bad manifest, a bad theme, a bad set', () => {
    expect(() => definePlugins({ context: ctx, plugins: [{ manifest: { id: 'x' } }] })).toThrow('plugins.errors.composition_invalid');
    expect(() => definePlugins({ context: ctx, plugins: [], themes: [{ manifest: {} }] })).toThrow('plugins.errors.composition_invalid');
    expect(() => definePlugins({ context: ctx, plugins: [{ manifest: json(plugin('s.e.a', { requires: { 's.e.b': '*' } })) }] })).toThrow('plugins.errors.composition_invalid');
  });

  it('a plugin only migrates its own tables, never with a name already taken', () => {
    const bad = () => definePlugins({ context: ctx, plugins: [{ manifest: json(plugin('s.e.cupones')), migrations: [migration('2026_12_01_100000_pedidos_create_orders_table')] }] });
    expect(bad).toThrow('plugins.errors.composition_invalid');
    try {
      bad();
    } catch (e) {
      expect((e as { params?: { first?: string } }).params?.first).toContain('plugins.compose.migration_prefix');
    }
    const twice = () =>
      definePlugins({ context: ctx, plugins: [{ manifest: json(plugin('s.e.cupones')), migrations: [migration('2026_12_01_100000_cupones_a'), migration('2026_12_01_100000_cupones_a')] }] });
    expect(twice).toThrow('plugins.errors.composition_invalid');
    const notAName = () => definePlugins({ context: ctx, plugins: [{ manifest: json(plugin('s.e.cupones')), migrations: [migration('cupones_a')] }] });
    expect(notAName).toThrow('plugins.errors.composition_invalid');
  });
});
