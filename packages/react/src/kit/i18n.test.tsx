// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { KitProvider, kitMessages, kitText, Spinner, useKitText } from './index.js';
import { interpolate } from './i18n.js';

afterEach(cleanup);

function Show({ k }: { k: 'kit.pagination.page' }): JSX.Element {
  const t = useKitText();
  return <span>{t(k, { page: 3 })}</span>;
}

describe('kit i18n', () => {
  it('es and en have exactly the same keys, none empty', () => {
    expect(Object.keys(kitMessages.es).sort()).toEqual(Object.keys(kitMessages.en).sort());
    for (const table of [kitMessages.en, kitMessages.es]) for (const v of Object.values(table)) expect(v.trim()).not.toBe('');
  });

  it('kitText picks the locale (es-* too) and falls back to en', () => {
    expect(kitText('es', 'kit.close')).toBe('Cerrar');
    expect(kitText('es-MX', 'kit.close')).toBe('Cerrar');
    expect(kitText('fr', 'kit.close')).toBe('Close');
    expect(kitText('en', 'kit.pagination.page', { page: 2 })).toBe('Page 2');
  });

  it('interpolate leaves unknown params alone', () => {
    expect(interpolate('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    expect(interpolate('plain')).toBe('plain');
  });

  it("the app translator wins; keys it does not know fall back to the kit's", () => {
    const t = (key: string, params?: Readonly<Record<string, string | number>>): string =>
      key === 'kit.pagination.page' ? `Pág. ${String(params?.['page'])}` : key === 'kit.loading' ? '' : key;
    render(
      <KitProvider locale="es" t={t}>
        <Show k="kit.pagination.page" />
        <Spinner />
      </KitProvider>,
    );
    expect(screen.getByText('Pág. 3')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Cargando…');
  });

  it('defaults to en without a provider', () => {
    render(<Show k="kit.pagination.page" />);
    expect(screen.getByText('Page 3')).toBeTruthy();
  });
});

describe('kit i18n without KitProvider', () => {
  it("follows the package's I18nProvider locale and messages", async () => {
    const { I18nProvider } = await import('../i18n/index.js');
    render(
      <I18nProvider locale="es" messages={{ es: { 'kit.pagination.page': 'Hoja {page}' } }}>
        <Show k="kit.pagination.page" />
        <Spinner />
      </I18nProvider>,
    );
    expect(screen.getByText('Hoja 3')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Cargando…');
  });
});
