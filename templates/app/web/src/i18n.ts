/**
 * The frontend's messages: the app's own (lang/*.json, shared with the API) and
 * the generated modules' (modules/messages.ts: menu labels, columns, forms).
 * The app's keys win, so you can reword a generated label in lang/*.json.
 */
import en from '../../lang/en.json';
import es from '../../lang/es.json';
import { messages as moduleMessages } from './modules/messages.js';

type Catalog = Readonly<Record<string, string>>;

const catalogs: Readonly<Record<string, Catalog>> = {
  es: { ...moduleMessages['es'], ...es },
  en: { ...moduleMessages['en'], ...en },
};

export function currentLocale(): 'es' | 'en' {
  return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'es';
}

export function t(key: string, params: Readonly<Record<string, string | number>> = {}): string {
  const message = catalogs[currentLocale()]?.[key] ?? catalogs['es']?.[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}
