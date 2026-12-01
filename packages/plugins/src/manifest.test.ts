import { describe, expect, it } from 'vitest';
import { parsePluginManifest, parseThemeManifest, pluginModule, pluginTablePrefix, settingRule } from './manifest.js';

export const coupons = {
  $schema: 'https://solobrand.ai/schemas/plugin@1.json',
  id: 'solobrand.ecommerce.cupones',
  version: '1.0.0',
  name: { es: 'Cupones', en: 'Coupons' },
  description: { es: 'Códigos promocionales.', en: 'Promo codes.' },
  publisher: 'solobrand',
  targets: { ecommerce: '^1.0' },
  framework: '^0.1',
  requires: { 'solobrand.ecommerce.pedidos': '^1.0' },
  permissions: ['cupones.view', 'cupones.manage'],
  settings: { max_por_pedido: 'integer|min:1|max:10', api_key: 'secret|required|string|max:200' },
  services: ['ai.search'],
  events: { emits: ['cupon.aplicado'], listens: ['pedido.pagado'] },
};

describe('parsePluginManifest', () => {
  it('accepts a full manifest and drops $schema', () => {
    const r = parsePluginManifest(coupons);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.id).toBe('solobrand.ecommerce.cupones');
    expect('$schema' in r.manifest).toBe(false);
  });

  it('fills the optional parts with empty values', () => {
    const { requires: _r, permissions: _p, settings: _s, services: _sv, events: _e, ...min } = coupons;
    const r = parsePluginManifest(min);
    expect(r.ok && r.manifest).toMatchObject({ requires: {}, permissions: [], settings: {}, services: [], events: { emits: [], listens: [] } });
  });

  it.each([
    ['an id with two segments', { id: 'solobrand.cupones' }],
    ['an uppercase id', { id: 'Solobrand.ecommerce.cupones' }],
    ['a range as version', { version: '^1.0.0' }],
    ['a missing language', { name: { es: 'Cupones' } }],
    ['no targets', { targets: {} }],
    ['a bad range', { framework: 'latest' }],
    ['an unknown key', { extra: true }],
    ['a bad service name', { services: ['AI'] }],
  ])('refuses %s', (_label, patch) => {
    const r = parsePluginManifest({ ...coupons, ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]?.key).toBe('plugins.manifest.invalid_field');
  });

  it('refuses a plugin that requires itself', () => {
    const r = parsePluginManifest({ ...coupons, requires: { 'solobrand.ecommerce.cupones': '^1' } });
    expect(!r.ok && r.issues.map((i) => i.key)).toEqual(['plugins.manifest.requires_itself']);
  });

  it('refuses a permission outside the module and duplicates', () => {
    const r = parsePluginManifest({ ...coupons, permissions: ['pedidos.view', 'cupones.view', 'cupones.view'], services: ['ai.search', 'ai.search'], events: { emits: ['a.b', 'a.b'], listens: ['c.d', 'c.d'] } });
    expect(!r.ok && r.issues.map((i) => i.key)).toEqual([
      'plugins.manifest.permission_prefix',
      'plugins.manifest.duplicate',
      'plugins.manifest.duplicate',
      'plugins.manifest.duplicate',
      'plugins.manifest.duplicate',
    ]);
  });

  it('refuses a setting that is only `secret`', () => {
    const r = parsePluginManifest({ ...coupons, settings: { token: 'secret' } });
    expect(!r.ok && r.issues[0]?.key).toBe('plugins.manifest.setting_without_rules');
  });

  it('accepts a module with dashes in its permissions', () => {
    const r = parsePluginManifest({ ...coupons, id: 'acme.tienda.tarjetas-regalo', permissions: ['tarjetas-regalo.view'] });
    expect(r.ok).toBe(true);
  });
});

describe('parseThemeManifest', () => {
  const theme = { id: 'solobrand.ecommerce.aurora', version: '1.0.0', name: coupons.name, description: coupons.description, publisher: 'solobrand', targets: { ecommerce: '^1' }, framework: '^0.1' };
  it('accepts a theme', () => {
    expect(parseThemeManifest(theme).ok).toBe(true);
  });
  it('refuses plugin keys in a theme', () => {
    expect(parseThemeManifest({ ...theme, requires: {} }).ok).toBe(false);
  });
});

describe('helpers', () => {
  it('module and table prefix', () => {
    expect(pluginModule('acme.tienda.tarjetas-regalo')).toBe('tarjetas-regalo');
    expect(pluginTablePrefix('acme.tienda.tarjetas-regalo')).toBe('tarjetas_regalo');
  });
  it('settingRule takes `secret` out', () => {
    expect(settingRule('secret|required|string')).toEqual({ secret: true, rules: 'required|string' });
    expect(settingRule(' integer | min:1 ')).toEqual({ secret: false, rules: 'integer|min:1' });
  });
});
