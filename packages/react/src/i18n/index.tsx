/**
 * A tiny i18n for the kit: `useT()` → `t(key, params)`, es and en built in,
 * the browser's language by default. Apps add or override strings through
 * `<I18nProvider messages={{ es: {...}, en: {...} }}>`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { messages as builtIn } from './messages.js';

export { en, es, messages } from './messages.js';
export type { MessageKey } from './messages.js';

export const LOCALES = ['es', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export type TranslateParams = Readonly<Record<string, string | number>>;
export type Translate = (key: string, params?: TranslateParams) => string;
export type Catalog = Readonly<Partial<Record<Locale, Readonly<Record<string, string>>>>>;

/** The first of `languages` that is es or en (by primary subtag); else `DEFAULT_LOCALE`. */
export function detectLocale(languages?: readonly string[]): Locale {
  const list = languages ?? (typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []);
  for (const tag of list) {
    if (typeof tag !== 'string') continue;
    const primary = tag.split(/[-_]/)[0]?.toLowerCase();
    const hit = LOCALES.find((l) => l === primary);
    if (hit) return hit;
  }
  return DEFAULT_LOCALE;
}

/** `{name}` placeholders; an unknown one is left as written. */
export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}

/** A translator over the built-in strings plus `extra`; a missing key falls back to en, then to the key. */
export function createT(locale: Locale, extra: Catalog = {}): Translate {
  const own = (l: Locale, key: string): string | undefined => {
    const fromExtra = extra[l];
    if (fromExtra && Object.prototype.hasOwnProperty.call(fromExtra, key)) return fromExtra[key];
    const base = builtIn[l];
    if (base && Object.prototype.hasOwnProperty.call(base, key)) return base[key];
    return undefined;
  };
  return (key, params) => interpolate(own(locale, key) ?? own('en', key) ?? key, params);
}

interface I18nValue {
  readonly locale: Locale;
  readonly setLocale: (locale: Locale) => void;
  readonly t: Translate;
}

const I18nContext = createContext<I18nValue | null>(null);

export interface I18nProviderProps {
  /** Fixed locale; default: the browser's. */
  readonly locale?: Locale;
  /** Extra or overriding strings per locale. */
  readonly messages?: Catalog;
  /**
   * Keep `<html lang>` equal to the active locale (default true), so a screen reader reads the
   * page in the language it is written in (WCAG 3.1.1). Turn it off for a nested provider that
   * only covers part of the page.
   */
  readonly documentLang?: boolean;
  readonly children?: ReactNode;
}

export function I18nProvider({ locale, messages, documentLang = true, children }: I18nProviderProps): JSX.Element {
  const [current, setCurrent] = useState<Locale>(() => locale ?? detectLocale());
  const active = locale ?? current;
  useEffect(() => {
    if (documentLang && typeof document !== 'undefined') document.documentElement.lang = active;
  }, [active, documentLang]);
  const setLocale = useCallback((l: Locale) => setCurrent(l), []);
  const value = useMemo<I18nValue>(() => ({ locale: active, setLocale, t: createT(active, messages) }), [active, setLocale, messages]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

let fallback: I18nValue | null = null;
function fallbackValue(): I18nValue {
  // Without a provider: the browser's locale, built-in strings, fixed.
  fallback ??= (() => {
    const l = detectLocale();
    return { locale: l, setLocale: () => undefined, t: createT(l) };
  })();
  return fallback;
}

/** `{ locale, setLocale, t }`. Works without a provider (browser locale). */
export function useI18n(): I18nValue {
  return useContext(I18nContext) ?? fallbackValue();
}

/** The translate function: `const t = useT(); t('auth.login.title')`. */
export function useT(): Translate {
  return useI18n().t;
}
