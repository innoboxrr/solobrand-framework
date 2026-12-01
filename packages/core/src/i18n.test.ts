import { describe, expect, it } from 'vitest';
import { coreMessages, createTranslator, interpolate, STATUS } from './index.js';

describe('Translator', () => {
  const t = () =>
    createTranslator('es', {
      en: { hello: 'Hello {name}', only_en: 'English only', count: '{n} items' },
      es: { hello: 'Hola {name}' },
    });

  it('translates in its locale with {param} interpolation', () => {
    expect(t().locale).toBe('es');
    expect(t().t('hello', { name: 'Ana' })).toBe('Hola Ana');
  });

  it('falls back to en, then to the key', () => {
    expect(t().t('only_en')).toBe('English only');
    expect(t().t('missing.key')).toBe('missing.key');
  });

  it('falls back from a regional locale to its base language', () => {
    const tr = t().withLocale('es-MX');
    expect(tr.t('hello', { name: 'Luis' })).toBe('Hola Luis');
    tr.add('es-MX', { hello: '¡Qué onda {name}!' });
    expect(tr.t('hello', { name: 'Luis' })).toBe('¡Qué onda Luis!');
  });

  it('withLocale returns another translator over the same catalog', () => {
    const es = t();
    const en = es.withLocale('en');
    expect(en.locale).toBe('en');
    expect(es.locale).toBe('es');
    expect(en.t('hello', { name: 'Bo' })).toBe('Hello Bo');
    en.add('es', { late: 'tarde' });
    expect(es.t('late')).toBe('tarde');
  });

  it('add merges and overrides messages', () => {
    const tr = t();
    tr.add('es', { hello: 'Buenas {name}', extra: 'x' });
    expect(tr.t('hello', { name: 'Ana' })).toBe('Buenas Ana');
    expect(tr.t('extra')).toBe('x');
  });

  it('has looks at the locale itself, without falling back', () => {
    const tr = t();
    expect(tr.has?.('es', 'hello')).toBe(true);
    expect(tr.has?.('es', 'only_en')).toBe(false);
    expect(tr.has?.('en', 'only_en')).toBe(true);
    expect(tr.withLocale('en').has?.('es', 'hello')).toBe(true);
  });

  it('defaults to en with no messages', () => {
    const tr = createTranslator();
    expect(tr.locale).toBe('en');
    expect(tr.t('k')).toBe('k');
  });

  it('interpolates numbers, leaves unknown params, ignores prototype names', () => {
    expect(interpolate('{n} items', { n: 3 })).toBe('3 items');
    expect(interpolate('{a} and {b}', { a: 'x' })).toBe('x and {b}');
    expect(interpolate('{toString}', {})).toBe('{toString}');
    expect(interpolate('no params')).toBe('no params');
  });

  it('core ships es and en for every error code with the same keys', () => {
    for (const code of Object.keys(STATUS)) {
      expect(coreMessages.en[`errors.${code}`]).toBeTypeOf('string');
      expect(coreMessages.es[`errors.${code}`]).toBeTypeOf('string');
    }
    expect(Object.keys(coreMessages.es).sort()).toEqual(Object.keys(coreMessages.en).sort());
  });
});
