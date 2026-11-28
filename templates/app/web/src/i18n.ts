/** The frontend's messages come from the same lang/ files as the API. */
import en from '../../lang/en.json';
import es from '../../lang/es.json';

const catalogs: Readonly<Record<string, Readonly<Record<string, string>>>> = { es, en };

export function currentLocale(): 'es' | 'en' {
  return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'es';
}

export function t(key: string, params: Readonly<Record<string, string | number>> = {}): string {
  const message = catalogs[currentLocale()]?.[key] ?? catalogs['es']?.[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}
