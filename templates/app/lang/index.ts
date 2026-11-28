/** The app's own messages, by locale. Every key in es.json must be in en.json and back (tests/lang.test.ts). */
import en from './en.json';
import es from './es.json';

export const messages: Readonly<Record<'es' | 'en', Readonly<Record<string, string>>>> = { es, en };
