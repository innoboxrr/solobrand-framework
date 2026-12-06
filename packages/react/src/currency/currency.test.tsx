// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChargedIn, Converted, loadCurrencies, resetCurrencies, useCurrencies, type CurrenciesView } from './index.js';

const VIEW: CurrenciesView = {
  base: 'MXN',
  display: ['USD'],
  rates: [{ base: 'MXN', quote: 'USD', rate_e8: 5_731_000, asOf: '2026-11-30', source: 'ecb', stale: false }],
};

function Price({ url }: { url: string }) {
  const { view, chosen, choose } = useCurrencies(url);
  return (
    <div>
      <span data-testid="chosen">{chosen ?? '-'}</span>
      <Converted minor={100000} currency="MXN" view={view} chosen={chosen} locale="en-US" title={(date, base) => `${base} ${date}`} />
      <ChargedIn currency="MXN" chosen={chosen}>{(base) => `Charged in ${base}`}</ChargedIn>
      <button type="button" onClick={() => choose('USD')}>usd</button>
    </div>
  );
}

beforeEach(() => {
  resetCurrencies();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: VIEW }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('currency kit (P24-136)', () => {
  it('starts in the base: nothing converted, no note; one read per url', async () => {
    render(<Price url="/api/public/currencies" />);
    await act(async () => void (await loadCurrencies('/api/public/currencies')));
    expect(screen.getByTestId('chosen').textContent).toBe('MXN');
    expect(document.querySelector('[data-converted]')).toBeNull();
    expect(screen.queryByText(/Charged in/)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('once the visitor picks another currency: «≈» with the rate date, and what is charged; kept on the device', async () => {
    render(<Price url="/api/public/currencies" />);
    await act(async () => void (await loadCurrencies('/api/public/currencies')));
    act(() => screen.getByText('usd').click());
    const converted = document.querySelector('[data-converted]');
    expect(converted?.textContent).toContain('≈');
    expect(converted?.getAttribute('title')).toContain('MXN');
    expect(screen.getByText('Charged in MXN')).toBeTruthy();
    expect(localStorage.getItem('sb-currency')).toBe('USD');
  });

  it('a failed read keeps prices in their own currency', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    render(<Price url="/api/x" />);
    await act(async () => void (await loadCurrencies('/api/x')));
    expect(screen.getByTestId('chosen').textContent).toBe('-');
    expect(document.querySelector('[data-converted]')).toBeNull();
  });
});
