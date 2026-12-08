/**
 * Translation catalogs of the generated modules. Every text a person reads is
 * a key; the words come from here in `es` and `en`. Model and field names are
 * humanized from the spec (the same in both locales: they are the app's words).
 */
import type { GeneratedFile } from '../../contracts.js';
import { fieldKey, humanize, key, type Locale, type UiModel } from './ui.js';

export type Catalog = Readonly<Record<string, string>>;

const CRUD: Readonly<Record<string, Readonly<Record<Locale, string>>>> = {
  actions: { es: 'Acciones', en: 'Actions' },
  back: { es: 'Volver', en: 'Back' },
  cancel: { es: 'Cancelar', en: 'Cancel' },
  choose: { es: 'Elige…', en: 'Choose…' },
  confirm_delete: { es: 'Esta acción no se puede deshacer.', en: 'This cannot be undone.' },
  confirm_delete_title: { es: '¿Eliminar este registro?', en: 'Delete this record?' },
  conflict: {
    es: 'No se pudo guardar: choca con otro registro o con un cambio reciente. Recarga e inténtalo de nuevo.',
    en: 'This could not be saved: it conflicts with another record or a recent change. Reload and try again.',
  },
  create: { es: 'Crear', en: 'Create' },
  create_title: { es: 'Crear: {model}', en: 'Create: {model}' },
  delete: { es: 'Eliminar', en: 'Delete' },
  edit: { es: 'Editar', en: 'Edit' },
  edit_title: { es: 'Editar: {model}', en: 'Edit: {model}' },
  empty_description: { es: 'Crea el primero para empezar.', en: 'Create the first one to get started.' },
  empty_search: { es: 'Nada coincide con «{q}».', en: 'Nothing matches “{q}”.' },
  empty_title: { es: 'Todavía no hay nada aquí', en: 'Nothing here yet' },
  error: { es: 'No se pudo completar. Inténtalo de nuevo.', en: 'Something went wrong. Please try again.' },
  forbidden: { es: 'No tienes permiso para hacer esto.', en: 'You do not have permission to do this.' },
  invalid_choice: { es: 'Elige una de las opciones.', en: 'Choose one of the options.' },
  invalid_date: { es: 'Escribe una fecha válida.', en: 'Enter a valid date.' },
  invalid_json: { es: 'Escribe JSON válido.', en: 'Enter valid JSON.' },
  invalid_money: { es: 'Escribe un importe con hasta 2 decimales.', en: 'Enter an amount with up to 2 decimals.' },
  invalid_number: { es: 'Escribe un número entero.', en: 'Enter a whole number.' },
  loading: { es: 'Cargando…', en: 'Loading…' },
  next: { es: 'Siguiente', en: 'Next' },
  no: { es: 'No', en: 'No' },
  none: { es: '—', en: '—' },
  not_found: { es: 'No existe o no tienes acceso.', en: 'It does not exist or you have no access to it.' },
  page: { es: 'Página {page} de {pages}', en: 'Page {page} of {pages}' },
  previous: { es: 'Anterior', en: 'Previous' },
  record: { es: '{model} #{id}', en: '{model} #{id}' },
  required: { es: 'Este campo es obligatorio.', en: 'This field is required.' },
  save: { es: 'Guardar', en: 'Save' },
  saving: { es: 'Guardando…', en: 'Saving…' },
  search: { es: 'Buscar', en: 'Search' },
  search_options: { es: 'Buscar en {field}', en: 'Search {field}' },
  total: { es: '{total} en total', en: '{total} in total' },
  yes: { es: 'Sí', en: 'Yes' },
};

/** Keys every module uses, under `web.crud.`. */
export const CRUD_KEYS: readonly string[] = Object.keys(CRUD).map((k) => `web.crud.${k}`);

export function crudMessages(locale: Locale): Catalog {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(CRUD)) out[`web.crud.${k}`] = v[locale];
  return out;
}

/**
 * The module's own keys: title, singular, a label per field, a label per enum value. The words
 * come from the model's `labels` for that locale (P24-135); what it does not say is the humanized
 * identifier, as before.
 */
export function moduleMessages(m: UiModel, locale: Locale): Catalog {
  const labels = m.info.spec.labels?.[locale];
  const out: Record<string, string> = {
    [key(m, 'title')]: labels?.title ?? humanize(m.module.replace(/-/g, '_')),
    [key(m, 'singular')]: labels?.singular ?? humanize(m.name),
  };
  for (const f of m.all) {
    out[fieldKey(m, f.name)] = labels?.fields?.[f.name] ?? humanize(f.name);
    for (const v of f.values) out[key(m, `enum.${f.name}.${v}`)] = labels?.enum?.[f.name]?.[v] ?? humanize(v.replace(/[\s.-]+/g, '_'));
  }
  return out;
}

/** Pretty JSON, keys sorted, one trailing newline: stable bytes. */
export function jsonFile(catalog: Catalog): string {
  const sorted: Record<string, string> = {};
  for (const k of Object.keys(catalog).sort()) sorted[k] = catalog[k] ?? '';
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

export function moduleCatalogs(m: UiModel): GeneratedFile[] {
  return m.locales.map((l) => ({
    path: `web/src/modules/${m.module}/i18n.${l}.json`,
    contents: jsonFile(moduleMessages(m, l)),
    kind: 'generated',
    generator: 'react',
  }));
}
