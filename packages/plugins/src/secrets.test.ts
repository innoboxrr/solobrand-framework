import { describe, expect, it } from 'vitest';
import * as plugins from './index.js';
import { createSecretBox, isStrongAppKey } from './secrets.js';

const KEY = 'x'.repeat(40);

describe('the secret box', () => {
  it('seals and opens, a new IV every time', async () => {
    const box = createSecretBox(KEY);
    const a = await box.seal('sk_live_1', 'p:k');
    const b = await box.seal('sk_live_1', 'p:k');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(await box.open(a, 'p:k')).toBe('sk_live_1');
  });

  it('another key, another context or a tampered value does not open', async () => {
    const sealed = await createSecretBox(KEY).seal('s', 'p:k');
    expect(await createSecretBox('y'.repeat(40)).open(sealed, 'p:k')).toBeNull();
    expect(await createSecretBox(KEY).open(sealed, 'p:other')).toBeNull();
    const [v, iv, ct] = sealed.split('.');
    expect(await createSecretBox(KEY).open(`${v}.${iv}.${(ct ?? '').slice(0, -2)}AA`, 'p:k')).toBeNull();
    for (const bad of ['', 'v2.a.b', 'v1.!!.b', 'v1.YQ.b', 'v1.a.b.c', `v1.${iv}.@@`, `v1.${iv}.a`]) expect(await createSecretBox(KEY).open(bad, 'p:k')).toBeNull();
  });

  it('refuses a weak APP_KEY', () => {
    expect(isStrongAppKey('short')).toBe(false);
    expect(isStrongAppKey(42)).toBe(false);
    expect(() => createSecretBox('short')).toThrow('plugins.errors.app_key_missing');
  });

  it('the package exports its public surface', () => {
    for (const name of ['parsePluginManifest', 'parseThemeManifest', 'resolvePlugins', 'satisfies', 'createSecretBox', 'createPluginRegistry', 'createPluginStatesTable', 'definePlugins', 'defineAppPlugin', 'pluginsProvider', 'pluginGate', 'pluginsMessages']) {
      expect(plugins).toHaveProperty(name);
    }
    expect(Object.keys(plugins.pluginsMessages.es).sort()).toEqual(Object.keys(plugins.pluginsMessages.en).sort());
  });
});
