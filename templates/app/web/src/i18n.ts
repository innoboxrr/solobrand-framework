/**
 * The frontend's messages: the app's own (lang/*.json, shared with the API) and
 * the generated modules' (modules/messages.ts: menu labels, columns, forms).
 * The app's keys win, so you can reword a generated label in lang/*.json.
 *
 * And the ONE locale of the page (AUD-16): this module's `t`, the kit's `I18nProvider`
 * (App.tsx passes `useLocale()`), the API clients' `Accept-Language` (`currentLocale`) and
 * `<html lang>` all read it, so the screen, the server's messages and what a screen reader
 * announces never disagree. It starts from the browser's languages; `setLocale()` changes it.
 */
import { useSyncExternalStore } from 'react';
import en from '../../lang/en.json';
import es from '../../lang/es.json';
import { messages as moduleMessages } from './modules/messages.js';

type Catalog = Readonly<Record<string, string>>;

export type AppLocale = 'es' | 'en';
export const LOCALES: readonly AppLocale[] = ['es', 'en'];
/** When none of the browser's languages is one of ours. */
export const FALLBACK_LOCALE: AppLocale = 'es';
const KEY = 'sb-locale';

const catalogs: Record<AppLocale, Catalog> = {
  es: { ...moduleMessages['es'], ...es },
  en: { ...moduleMessages['en'], ...en },
};

/**
 * Texts the app does not ship itself (a plugin's lang/, via web/src/plugins.ts). The app wins:
 * a key it already has is never overwritten, so it can reword a plugin in its own lang/.
 */
export function registerMessages(messages: { readonly es: Catalog; readonly en: Catalog }): void {
  for (const l of LOCALES) catalogs[l] = { ...messages[l], ...catalogs[l] };
}

const isLocale = (value: unknown): value is AppLocale => value === 'es' || value === 'en';

/** The user's choice (remembered per browser), else the first of the browser's languages we have. */
export function detectLocale(languages?: readonly string[]): AppLocale {
  try {
    const saved = localStorage.getItem(KEY);
    if (isLocale(saved)) return saved;
  } catch {
    // No storage (private mode, tests): fall through to the browser's languages.
  }
  const list = languages ?? (typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]);
  for (const tag of list) {
    const primary = typeof tag === 'string' ? tag.split(/[-_]/)[0]?.toLowerCase() : undefined;
    if (isLocale(primary)) return primary;
  }
  return FALLBACK_LOCALE;
}

let locale: AppLocale = detectLocale();
const listeners = new Set<() => void>();

function syncDocument(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}
syncDocument();

export function currentLocale(): AppLocale {
  return locale;
}

/** Switches the whole page: messages, the kit, Accept-Language and `<html lang>`. */
export function setLocale(next: AppLocale): void {
  if (next === locale) return;
  locale = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  syncDocument();
  for (const listener of listeners) listener();
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The locale, re-rendering when it changes. */
export function useLocale(): AppLocale {
  return useSyncExternalStore(subscribeLocale, currentLocale, currentLocale);
}

export function t(key: string, params: Readonly<Record<string, string | number>> = {}): string {
  const message = catalogs[currentLocale()][key] ?? catalogs[FALLBACK_LOCALE][key] ?? key;
  return message.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}
