/** How a value reads in the list and the detail page (a JSX expression). */
import { fieldKey, key, type UiField, type UiModel } from './ui.js';

/** Format helpers a display expression may use. */
export type FormatHelper = 'formatMoney' | 'formatDateTime' | 'formatDate';

export interface Display {
  readonly expr: string;
  readonly helpers: readonly FormatHelper[];
  readonly badge: boolean;
}

function base(m: UiModel, f: UiField, v: string): Display {
  switch (f.kind) {
    case 'money':
      return { expr: `formatMoney(${v}, currentLocale())`, helpers: ['formatMoney'], badge: false };
    case 'datetime':
      return { expr: `formatDateTime(${v}, currentLocale())`, helpers: ['formatDateTime'], badge: false };
    case 'date':
      return { expr: `formatDate(${v}, currentLocale())`, helpers: ['formatDate'], badge: false };
    case 'checkbox':
      return { expr: `<Badge>{${v} ? t('web.crud.yes') : t('web.crud.no')}</Badge>`, helpers: [], badge: true };
    case 'enum':
      return { expr: `<Badge>{t(\`${key(m, `enum.${f.name}`)}.\${${v}}\`)}</Badge>`, helpers: [], badge: true };
    case 'json':
      return { expr: `JSON.stringify(${v})`, helpers: [], badge: false };
    case 'relation':
      return { expr: `'#' + String(${v})`, helpers: [], badge: false };
    case 'integer':
      return { expr: `String(${v})`, helpers: [], badge: false };
    default:
      return { expr: v, helpers: [], badge: false };
  }
}

/** The value of `row.<field>`, with `—` for null. */
export function display(m: UiModel, f: UiField, row: string): Display {
  const v = `${row}.${f.name}`;
  const d = base(m, f, v);
  if (!f.nullable) return d;
  return { ...d, expr: `${v} === null ? t('web.crud.none') : ${d.expr}` };
}

export const label = (m: UiModel, f: UiField): string => `t('${fieldKey(m, f.name)}')`;

/** Which display helpers and whether Badge is needed, for a set of fields. */
export function needs(m: UiModel, fields: readonly UiField[]): { helpers: FormatHelper[]; badge: boolean; locale: boolean } {
  const ds = fields.map((f) => display(m, f, 'row'));
  const helpers = [...new Set(ds.flatMap((d) => d.helpers))].sort();
  return { helpers, badge: ds.some((d) => d.badge), locale: helpers.length > 0 };
}
