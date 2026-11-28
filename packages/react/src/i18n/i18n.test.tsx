// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import enJson from './en.json';
import esJson from './es.json';
import { createT, detectLocale, en, es, I18nProvider, interpolate, useI18n, useT } from './index.js';

afterEach(cleanup);

const files: Record<string, unknown> = { en: enJson, es: esJson };
const load = (name: string): unknown => files[name];

describe('messages', () => {
  it('es.json / en.json are exactly the runtime catalogs, and es and en have the same keys', () => {
    expect(load('en')).toEqual(en);
    expect(load('es')).toEqual(es);
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const v of [...Object.values(en), ...Object.values(es)]) expect(v.trim()).not.toBe('');
  });

  it('the no-enumeration texts say "if" in both languages', () => {
    expect(en['auth.forgot.sent']).toMatch(/^If /);
    expect(es['auth.forgot.sent']).toMatch(/^Si /);
    expect(en['auth.verify.sent']).toMatch(/^If /);
    expect(es['auth.verify.sent']).toMatch(/^Si /);
  });
});

describe('detectLocale', () => {
  it('takes the first supported primary subtag, else en', () => {
    expect(detectLocale(['fr-FR', 'es-MX', 'en'])).toBe('es');
    expect(detectLocale(['en_GB'])).toBe('en');
    expect(detectLocale(['ES'])).toBe('es');
    expect(detectLocale(['de'])).toBe('en');
    expect(detectLocale([])).toBe('en');
  });

  it('defaults to the browser languages', () => {
    const spy = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['es-ES']);
    expect(detectLocale()).toBe('es');
    spy.mockReturnValue([]);
    const lang = vi.spyOn(navigator, 'language', 'get').mockReturnValue('es');
    expect(detectLocale()).toBe('es');
    spy.mockRestore();
    lang.mockRestore();
  });
});

describe('createT / interpolate', () => {
  it('translates, falls back to en then to the key, and overrides with extra strings', () => {
    const t = createT('es', { es: { 'auth.login.title': 'Entra', 'app.hi': 'Hola {name}' }, en: { 'app.only_en': 'Only EN' } });
    expect(t('auth.login.title')).toBe('Entra');
    expect(t('auth.email')).toBe('Correo electrónico');
    expect(t('app.hi', { name: 'Ana' })).toBe('Hola Ana');
    expect(t('app.only_en')).toBe('Only EN');
    expect(t('missing.key')).toBe('missing.key');
    expect(t('toString')).toBe('toString');
  });

  it('leaves unknown placeholders as written', () => {
    expect(interpolate('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    expect(interpolate('{a}')).toBe('{a}');
  });
});

function Probe(): JSX.Element {
  const t = useT();
  const { locale, setLocale } = useI18n();
  return (
    <button type="button" onClick={() => setLocale(locale === 'es' ? 'en' : 'es')}>
      {locale}:{t('auth.login.title')}
    </button>
  );
}

describe('I18nProvider / useT', () => {
  it('works without a provider (browser locale)', () => {
    render(<Probe />);
    expect(screen.getByRole('button').textContent).toMatch(/^(es|en):/);
    act(() => screen.getByRole('button').click()); // fixed: no-op
  });

  it('switches locale with setLocale', () => {
    render(
      <I18nProvider messages={{ en: { 'auth.login.title': 'Log in' } }}>
        <Probe />
      </I18nProvider>,
    );
    const btn = screen.getByRole('button');
    const first = btn.textContent;
    act(() => btn.click());
    expect(btn.textContent).not.toBe(first);
    expect([first, btn.textContent]).toContain('en:Log in');
    expect([first, btn.textContent]).toContain('es:Inicia sesión');
  });

  it('a fixed locale prop wins', () => {
    render(
      <I18nProvider locale="es">
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByRole('button').textContent).toBe('es:Inicia sesión');
  });

  it('keeps <html lang> equal to the active locale, also after setLocale (AUD-16, WCAG 3.1.1)', () => {
    document.documentElement.lang = 'xx';
    const { rerender } = render(
      <I18nProvider locale="es">
        <Probe />
      </I18nProvider>,
    );
    expect(document.documentElement.lang).toBe('es');
    rerender(
      <I18nProvider locale="en">
        <Probe />
      </I18nProvider>,
    );
    expect(document.documentElement.lang).toBe('en');
    cleanup();
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    const before = document.documentElement.lang;
    act(() => screen.getByRole('button').click());
    expect(document.documentElement.lang).not.toBe(before);
    expect(['es', 'en']).toContain(document.documentElement.lang);
  });

  it('documentLang={false} leaves <html lang> alone', () => {
    document.documentElement.lang = 'xx';
    render(
      <I18nProvider locale="es" documentLang={false}>
        <Probe />
      </I18nProvider>,
    );
    expect(document.documentElement.lang).toBe('xx');
  });
});
