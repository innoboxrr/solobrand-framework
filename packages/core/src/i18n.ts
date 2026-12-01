import type { Locale, Translator } from './contracts.js';

type Catalog = Map<string, Map<string, string>>;

/** The locale every lookup falls back to before giving up and returning the key. */
export const FALLBACK_LOCALE: Locale = 'en';

const PARAM = /\{(\w+)\}/g;

export function interpolate(message: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return message;
  return message.replace(PARAM, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}

/** 'es-MX' → ['es-MX', 'es', 'en']. */
function chain(locale: Locale): string[] {
  const out: string[] = [locale];
  const base = locale.split(/[-_]/)[0];
  if (base && base !== locale) out.push(base);
  if (!out.includes(FALLBACK_LOCALE)) out.push(FALLBACK_LOCALE);
  return out;
}

class CatalogTranslator implements Translator {
  constructor(
    readonly locale: Locale,
    private readonly catalog: Catalog,
  ) {}

  t(key: string, params?: Readonly<Record<string, string | number>>): string {
    for (const locale of chain(this.locale)) {
      const message = this.catalog.get(locale)?.get(key);
      if (message !== undefined) return interpolate(message, params);
    }
    return key;
  }

  /** Same catalog (messages added later are seen by both), another locale. */
  withLocale(locale: Locale): Translator {
    return new CatalogTranslator(locale, this.catalog);
  }

  has(locale: Locale, key: string): boolean {
    return this.catalog.get(locale)?.has(key) === true;
  }

  add(locale: Locale, messages: Readonly<Record<string, string>>): void {
    let map = this.catalog.get(locale);
    if (!map) {
      map = new Map();
      this.catalog.set(locale, map);
    }
    for (const [key, message] of Object.entries(messages)) map.set(key, message);
  }
}

export function createTranslator(
  locale: Locale = FALLBACK_LOCALE,
  messages: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
): Translator {
  const translator = new CatalogTranslator(locale, new Map());
  for (const [loc, msgs] of Object.entries(messages)) translator.add(loc, msgs);
  return translator;
}
