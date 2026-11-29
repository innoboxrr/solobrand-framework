/**
 * Names derived from a PascalCase singular model name. Pure and deterministic.
 *
 *   ServicioExtra → kebab `servicio-extra`, snake `servicio_extra`, camel `servicioExtra`,
 *   table `servicio_extras`, resource `servicio-extras`, foreign key `servicio_extra_id`.
 *
 * Plurals follow the app's first locale (`es` rules for Spanish apps, `en` otherwise),
 * applied to the last word only.
 */

export type NamingLocale = 'es' | 'en';

export function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter((w) => w.length > 0)
    .map((w) => w.toLowerCase());
}

export const kebab = (name: string): string => words(name).join('-');
export const snake = (name: string): string => words(name).join('_');
export function camel(name: string): string {
  const [first = '', ...rest] = words(name);
  return first + rest.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
}

const VOWELS = /[aeiouáéíóú]$/;

export function pluralWord(word: string, locale: NamingLocale): string {
  if (locale === 'es') {
    if (VOWELS.test(word)) return `${word}s`;
    if (word.endsWith('z')) return `${word.slice(0, -1)}ces`;
    if (word.endsWith('s') || word.endsWith('x')) return word;
    return `${word}es`;
  }
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

/**
 * `plural` is the model's `plural` from app.json (snake_case), for when the rule gets it
 * wrong (an English word in a Spanish app: `Lead` → `leades`; with `"plural": "leads"`, `leads`).
 */
function pluralWords(name: string, locale: NamingLocale, plural?: string): string[] {
  if (plural !== undefined) return words(plural);
  const w = words(name);
  const last = w.pop() ?? '';
  return [...w, pluralWord(last, locale)];
}

export const tableName = (name: string, locale: NamingLocale, plural?: string): string => pluralWords(name, locale, plural).join('_');
export const resourceName = (name: string, locale: NamingLocale, plural?: string): string => pluralWords(name, locale, plural).join('-');
export const foreignKey = (name: string): string => `${snake(name)}_id`;
export function pluralCamel(name: string, locale: NamingLocale, plural?: string): string {
  return camel(pluralWords(name, locale, plural).join('_'));
}
