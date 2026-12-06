/**
 * Showing prices in a visitor's currency (P24-136; ported from sb-app-9's catalog currency-kit at
 * df5c073): only @solobrand/core, React, fetch and localStorage — no app, no i18n (every text
 * comes in as a prop). The server side is @solobrand/platform's `currenciesView`.
 *
 *   const { view, chosen, choose } = useCurrencies('/api/public/catalog/currencies');
 *   <Converted minor={15000} currency="MXN" view={view} chosen={chosen} locale="es-MX" title={(date, base) => …} />
 *   <ChargedIn currency="MXN" chosen={chosen}>{(base) => `Se cobra en ${base}`}</ChargedIn>
 *
 * What is charged is always the original: a conversion is shown as «≈», in whole units, with the
 * date of its rate.
 */
import { displayPrice, money, type Rate } from '@solobrand/core';
import { useEffect, useState, type ReactNode } from 'react';

/** What `currenciesView` answers. */
export interface CurrenciesView {
  readonly base: string;
  readonly display: readonly string[];
  readonly rates: readonly (Rate & { readonly stale: boolean })[];
}

const DEFAULT_KEY = 'sb-currency';
const cache = new Map<string, { view: CurrenciesView | null; promise: Promise<CurrenciesView | null> }>();
const listeners = new Set<() => void>();

/** Forgets every loaded answer (tests, or after the currencies changed in the panel). */
export function resetCurrencies(): void {
  cache.clear();
  listeners.forEach((l) => l());
}

/** One read per endpoint and page; null when it fails (prices stay in the base currency). */
export function loadCurrencies(url: string): Promise<CurrenciesView | null> {
  const hit = cache.get(url);
  if (hit !== undefined) return hit.promise;
  const entry: { view: CurrenciesView | null; promise: Promise<CurrenciesView | null> } = { view: null, promise: Promise.resolve(null) };
  entry.promise = fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
    .then(async (res) => (res.ok ? ((await res.json()) as { data: CurrenciesView }).data : null))
    .catch(() => null)
    .then((view) => {
      entry.view = view;
      listeners.forEach((l) => l());
      return view;
    });
  cache.set(url, entry);
  return entry.promise;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The currencies of `url` and the one this visitor chose (the base until they pick another; kept on the device). */
export function useCurrencies(url: string, storageKey = DEFAULT_KEY): { view: CurrenciesView | null; chosen: string | null; choose: (code: string) => void } {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = (): void => bump((n) => n + 1);
    listeners.add(l);
    void loadCurrencies(url);
    return () => void listeners.delete(l);
  }, [url]);
  const view = cache.get(url)?.view ?? null;
  const pick = stored(storageKey);
  const chosen = view === null ? null : pick !== null && view.display.includes(pick) ? pick : view.base;
  const choose = (code: string): void => {
    try {
      localStorage.setItem(storageKey, code);
    } catch {
      // a private window: only for this page
    }
    listeners.forEach((l) => l());
  };
  return { view, chosen, choose };
}

/** «≈ US$24» for a price in `currency` when the visitor chose another and a rate connects them; nothing otherwise. */
export function Converted({ minor, currency, view, chosen, locale, title, className }: { minor: number; currency: string; view: CurrenciesView | null; chosen: string | null; locale: string; title?: (date: string, base: string) => string; className?: string }) {
  if (view === null || chosen === null || chosen === currency) return null;
  let shown;
  try {
    shown = displayPrice(money(minor, currency), chosen, view.rates, locale);
  } catch {
    return null;
  }
  if (!shown.approx) return null;
  const date = shown.asOf === null ? '' : new Date(shown.asOf).toLocaleDateString(locale, { dateStyle: 'medium' });
  return (
    <span className={className} title={title?.(date, currency)} data-converted>
      {shown.text}
    </span>
  );
}

/** A note («se cobra en MXN») only while the visitor looks at another currency. */
export function ChargedIn({ currency, chosen, className, children }: { currency: string; chosen: string | null; className?: string; children: (base: string) => ReactNode }) {
  if (chosen === null || chosen === currency) return null;
  return <p className={className}>{children(currency)}</p>;
}
