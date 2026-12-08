/**
 * App-level frontend files: the module list the template's App.tsx mounts,
 * the merged message catalogs, and the shared helpers every module imports.
 */
import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, q, render, type Lines } from '../backend/code.js';
import { crudMessages, jsonFile } from './i18n.js';
import { appLocales, uiModels, type Locale } from './ui.js';

const file = (path: string, contents: string): GeneratedFile => ({ path, contents, kind: 'generated', generator: 'react' });

/**
 * `web/src/modules/index.ts`. With no UI models it is byte-identical to the
 * file the template ships (F5).
 */
export function modulesIndex(app: AppSpec): GeneratedFile {
  const models = uiModels(app);
  const lines: Lines = [
    GENERATED_HEADER,
    ...models.map((m) => `import { ${m.moduleId}Module } from ${q(`./${m.module}/routes.js`)};`),
    "import type { AppModule } from './types.js';",
    '',
    '/** The modules app.json generates, in menu order. */',
    `export const modules: readonly AppModule[] = [${models.map((m) => `${m.moduleId}Module`).join(', ')}];`,
  ];
  return file('web/src/modules/index.ts', render(lines));
}

const cap = (l: Locale): string => l.charAt(0).toUpperCase() + l.slice(1);

/** `web/src/modules/messages.ts`: every module catalog merged per locale. */
export function messagesFile(app: AppSpec): GeneratedFile {
  const models = uiModels(app);
  const locales = appLocales(app);
  const imports: string[] = [];
  for (const l of locales) imports.push(`import crud${cap(l)} from ${q(`./i18n.${l}.json`)};`);
  for (const m of models) for (const l of locales) imports.push(`import ${m.moduleId}${cap(l)} from ${q(`./${m.module}/i18n.${l}.json`)};`);
  const lines: Lines = [
    GENERATED_HEADER,
    ...imports,
    '',
    '/** Messages of the generated modules, per locale. The app\'s own keys stay in lang/*.json. */',
    'export const messages: Readonly<Record<string, Readonly<Record<string, string>>>> = {',
    ...locales.map((l) => `  ${l}: { ${[`crud${cap(l)}`, ...models.map((m) => `${m.moduleId}${cap(l)}`)].map((n) => `...${n}`).join(', ')} },`),
    '};',
  ];
  return file('web/src/modules/messages.ts', render(lines));
}

/** `web/src/modules/i18n.<locale>.json`: the words every module shares. */
export function crudCatalogs(app: AppSpec): GeneratedFile[] {
  return appLocales(app).map((l) => file(`web/src/modules/i18n.${l}.json`, jsonFile(crudMessages(l))));
}

/** `web/src/modules/support.ts`: the API client, `t`, error mapping and relation options. */
export function supportFile(app: AppSpec): GeneratedFile {
  const fallback = appLocales(app)[0] ?? 'es';
  const lines: Lines = [
    GENERATED_HEADER,
    "import { createApiClient, type ApiClient, type ApiError } from '@solobrand/react';",
    "import { useCallback, useEffect, useState } from 'react';",
    "import { useLocation, useNavigate } from 'react-router-dom';",
    "import { currentLocale, t as appT } from '../i18n.js';",
    "import { messages } from './messages.js';",
    '',
    '/**',
    ' * The client every generated module uses: same origin, the session cookie, the CSRF header',
    ' * (fetched from `/auth/csrf`, retried once on 419), `Accept-Language` from the app locale.',
    ' * An index comes back whole (`{ data, meta }`); a single record is unwrapped from `{ data }`.',
    ' */',
    "export const api: ApiClient = createApiClient('', { locale: currentLocale });",
    '',
    '/** What an index answers: `{ data, meta }`. */',
    'export interface Page<T> {',
    '  readonly data: readonly T[];',
    '  readonly meta: { readonly page: number; readonly perPage: number; readonly total: number; readonly lastPage: number };',
    '}',
    '',
    'export interface PageQuery {',
    '  readonly page?: number | undefined;',
    '  readonly per_page?: number | undefined;',
    '  readonly q?: string | undefined;',
    '}',
    '',
    '/** Field → its first problem: a translation key, or a sentence the server already translated. */',
    'export type Errors = Readonly<Record<string, string>>;',
    '',
    '/**',
    " * The app's `t` first: its lang/*.json wins, so a generated label is reworded there (and the",
    " * template's `t` already merges these catalogs). Then the module catalogs, for a `t` that does not.",
    ' */',
    'export function t(key: string, params: Readonly<Record<string, string | number>> = {}): string {',
    '  const own = appT(key, params);',
    '  if (own !== key) return own;',
    `  const message = messages[currentLocale()]?.[key] ?? messages[${q(fallback)}]?.[key];`,
    '  if (message === undefined) return key;',
    '  return message.replace(/\\{(\\w+)\\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));',
    '}',
    '',
    '/** `validation.max` or `validation.max?max=20`: a key. Anything else is text, shown as it came. */',
    'const KEY = /^[a-z][a-z0-9_]*(?:\\.[a-z0-9_]+)+(?:\\?\\S*)?$/;',
    '',
    '/** A problem as text: keys (with their params) are translated, server sentences are left whole. */',
    'export function translate(message: string): string {',
    '  if (!KEY.test(message)) return message;',
    "  const at = message.indexOf('?');",
    '  if (at === -1) return t(message);',
    '  const params: Record<string, string> = {};',
    '  new URLSearchParams(message.slice(at + 1)).forEach((value, name) => {',
    '    params[name] = value;',
    '  });',
    '  return t(message.slice(0, at), params);',
    '}',
    '',
    'function isApiError(e: unknown): e is ApiError {',
    "  return typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number';",
    '}',
    '',
    "/** The server's 422 errors as field → first message. */",
    'export function errorsOf(e: unknown): Errors {',
    '  const out: Record<string, string> = {};',
    '  if (!isApiError(e) || e.errors === undefined) return out;',
    '  for (const [field, keys] of Object.entries(e.errors)) {',
    '    const first = keys[0];',
    '    if (first !== undefined) out[field] = first;',
    '  }',
    '  return out;',
    '}',
    '',
    '/** What the server said, when this app can show it: its first field error, else its message. */',
    'function serverText(e: ApiError): string | null {',
    '  const first = Object.values(e.errors ?? {}).find((m) => m.length > 0)?.[0];',
    '  for (const said of [first, e.message]) {',
    "    if (said === undefined || said === '') continue;",
    '    const text = translate(said);',
    '    if (!KEY.test(text)) return text; // a key no catalog knows (e.g. errors.forbidden) says nothing',
    '  }',
    '  return null;',
    '}',
    '',
    '/**',
    " * A failed request as text. A 404 (missing, or someone else's) reads as not found; a 5xx or a",
    ' * network failure as a retry. Otherwise what the server said, or a clear text by status:',
    ' * 403 no permission, 409 a conflict with the current state.',
    ' */',
    'export function failureText(e: unknown): string {',
    "  if (!isApiError(e) || e.status === 0 || e.status >= 500) return t('web.crud.error');",
    "  if (e.status === 404) return t('web.crud.not_found');",
    '  const said = serverText(e);',
    '  if (said !== null) return said;',
    "  if (e.status === 403) return t('web.crud.forbidden');",
    "  if (e.status === 409) return t('web.crud.conflict');",
    "  return t('web.crud.error');",
    '}',
    '',
    '/**',
    ' * How a failed request reads. A 401 (the session ended) goes to the login, which brings the',
    ' * user back here, and returns null; anything else is `failureText`.',
    ' */',
    'export function useFailure(): (e: unknown) => string | null {',
    '  const navigate = useNavigate();',
    '  const { pathname, search, hash } = useLocation();',
    '  return useCallback(',
    '    (e: unknown): string | null => {',
    '      if (isApiError(e) && e.status === 401) {',
    "        navigate('/login', { replace: true, state: { from: { pathname, search, hash } } });",
    '        return null;',
    '      }',
    '      return failureText(e);',
    '    },',
    '    [navigate, pathname, search, hash],',
    '  );',
    '}',
    '',
    'export interface Option {',
    '  readonly value: string;',
    '  readonly label: string;',
    '}',
    '',
    '/**',
    ' * Options for a belongs_to select: up to 100 rows of the related resource matching `search`',
    " * (its `?q`). The chosen value stays in the list even when this page of results lacks it.",
    ' */',
    'export function useOptions(path: string, labelField: string | null, search: string, current: string): readonly Option[] {',
    '  const [options, setOptions] = useState<readonly Option[]>([]);',
    '  useEffect(() => {',
    '    let alive = true;',
    '    const q = search.trim();',
    '    api',
    "      .get<Page<Record<string, unknown>>>(path, { per_page: 100, q: q === '' ? undefined : q })",
    '      .then((page) => {',
    '        if (!alive) return;',
    '        setOptions(',
    '          page.data.map((row) => {',
    "            const id = String(row['id']);",
    '            const label = labelField === null ? undefined : row[labelField];',
    "            return { value: id, label: typeof label === 'string' && label !== '' ? label : '#' + id };",
    '          }),',
    '        );',
    '      })',
    '      .catch(() => {',
    '        if (alive) setOptions([]);',
    '      });',
    '    return () => {',
    '      alive = false;',
    '    };',
    '  }, [path, labelField, search]);',
    "  if (current === '' || options.some((o) => o.value === current)) return options;",
    "  return [{ value: current, label: '#' + current }, ...options];",
    '}',
  ];
  return file('web/src/modules/support.ts', render(lines));
}

/**
 * `web/src/modules/format.ts`: pure conversions between what the API speaks
 * (integer cents, UTC ISO datetimes) and what inputs hold (strings). No
 * imports, so the generator's tests run it as written.
 */
export const FORMAT_SOURCE = `${GENERATED_HEADER}

/** Form state: every input holds a string. */
export type Values = Record<string, string>;
type Problems = Record<string, string>;

/** Major units as typed (\`12.5\`, \`12,50\`, \`-3\`) → integer cents, exactly (no float math). Null if not an amount. */
export function toCents(input: string): number | null {
  const m = /^(-)?(\\d{1,13})(?:[.,](\\d{0,2}))?$/.exec(input.trim());
  if (m === null) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] === '-' && cents !== 0 ? -cents : cents;
}

/** Integer cents → major units for an input: \`1250\` → \`12.50\`. */
export function fromCents(cents: number): string {
  const abs = Math.abs(Math.trunc(cents));
  const units = String(Math.floor(abs / 100));
  const rest = String(abs % 100).padStart(2, '0');
  return (cents < 0 ? '-' : '') + units + '.' + rest;
}

export function formatMoney(cents: number, locale?: string): string {
  return (cents / 100).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * UTC ISO from the API → the local \`YYYY-MM-DDTHH:mm:ss\` a datetime-local input (step 1) holds.
 * Seconds are kept, so saving an untouched form sends back the same instant.
 */
export function toDateTimeLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

/** A datetime-local value (local time; seconds and milliseconds optional, as browsers normalize it) → UTC ISO for the API. Null if it is not a date. */
export function fromDateTimeLocal(value: string): string | null {
  if (!/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,3})?)?$/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function formatDateTime(iso: string, locale?: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDate(value: string, locale?: string): string {
  const d = new Date(value.slice(0, 10) + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString(locale, { dateStyle: 'medium' });
}

// Readers: each takes the form values, the field and the problems so far, and
// returns the value the API expects (recording a problem key when it cannot).

const raw = (values: Values, name: string): string => (values[name] ?? '').trim();

function need(values: Values, name: string, problems: Problems): string {
  const v = raw(values, name);
  if (v === '') problems[name] = 'web.crud.required';
  return v;
}

export function str(values: Values, name: string, problems: Problems): string {
  return need(values, name, problems);
}

export function strOrNull(values: Values, name: string): string | null {
  const v = raw(values, name);
  return v === '' ? null : v;
}

function parseInt10(v: string, name: string, problems: Problems): number {
  if (!/^-?\\d{1,15}$/.test(v)) {
    problems[name] = 'web.crud.invalid_number';
    return 0;
  }
  return Number(v);
}

export function int(values: Values, name: string, problems: Problems): number {
  const v = need(values, name, problems);
  return v === '' ? 0 : parseInt10(v, name, problems);
}

export function intOrNull(values: Values, name: string, problems: Problems): number | null {
  const v = raw(values, name);
  return v === '' ? null : parseInt10(v, name, problems);
}

function parseCents(v: string, name: string, problems: Problems): number {
  const c = toCents(v);
  if (c === null) {
    problems[name] = 'web.crud.invalid_money';
    return 0;
  }
  return c;
}

export function cents(values: Values, name: string, problems: Problems): number {
  const v = need(values, name, problems);
  return v === '' ? 0 : parseCents(v, name, problems);
}

export function centsOrNull(values: Values, name: string, problems: Problems): number | null {
  const v = raw(values, name);
  return v === '' ? null : parseCents(v, name, problems);
}

function parseDateTime(v: string, name: string, problems: Problems): string {
  const iso = fromDateTimeLocal(v);
  if (iso === null) {
    problems[name] = 'web.crud.invalid_date';
    return v;
  }
  return iso;
}

export function dateTime(values: Values, name: string, problems: Problems): string {
  const v = need(values, name, problems);
  return v === '' ? v : parseDateTime(v, name, problems);
}

export function dateTimeOrNull(values: Values, name: string, problems: Problems): string | null {
  const v = raw(values, name);
  return v === '' ? null : parseDateTime(v, name, problems);
}

export function bool(values: Values, name: string): boolean {
  return values[name] === 'true';
}

function parseJson(v: string, name: string, problems: Problems): unknown {
  try {
    return JSON.parse(v) as unknown;
  } catch {
    problems[name] = 'web.crud.invalid_json';
    return null;
  }
}

export function json(values: Values, name: string, problems: Problems): unknown {
  const v = need(values, name, problems);
  return v === '' ? null : parseJson(v, name, problems);
}

export function jsonOrNull(values: Values, name: string, problems: Problems): unknown {
  const v = raw(values, name);
  return v === '' ? null : parseJson(v, name, problems);
}

export function choice<T extends string>(values: Values, name: string, options: readonly [T, ...T[]], problems: Problems): T {
  const v = need(values, name, problems);
  const found = options.find((o) => o === v);
  if (found === undefined && v !== '') problems[name] = 'web.crud.invalid_choice';
  return found ?? options[0];
}

export function choiceOrNull<T extends string>(values: Values, name: string, options: readonly T[], problems: Problems): T | null {
  const v = raw(values, name);
  if (v === '') return null;
  const found = options.find((o) => o === v);
  if (found === undefined) problems[name] = 'web.crud.invalid_choice';
  return found ?? null;
}
`;

export function formatFile(): GeneratedFile {
  return file('web/src/modules/format.ts', FORMAT_SOURCE);
}
