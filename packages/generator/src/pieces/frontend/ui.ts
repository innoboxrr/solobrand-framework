/**
 * What the frontend pieces need about one model, resolved once from the spec.
 * Built on the backend's `modelInfo` so the names that reach code and paths go
 * through the same checks (SEC-009) and the module talks to the exact routes
 * the backend generates (`/api/<resource>`).
 */
import type { ActionName, AppSpec, ModelSpec } from '../../contracts.js';
import type { Field } from '../backend/fields.js';
import { modelInfo, USER_MODEL, type ModelInfo } from '../backend/info.js';
import { words } from '../backend/naming.js';

export type Locale = 'es' | 'en';

/** How a value is edited and shown. */
export type UiKind = 'text' | 'email' | 'url' | 'tel' | 'textarea' | 'integer' | 'checkbox' | 'date' | 'datetime' | 'money' | 'enum' | 'json' | 'relation';

export interface UiRelation {
  readonly model: string;
  /** API path of the related resource: `/api/clientes`. */
  readonly path: string;
  /** Column shown as the option label, or null for `#id`. */
  readonly labelField: string | null;
  /** True when the related resource has an index the form can load options from. */
  readonly loadable: boolean;
  /** The related index's `?q` field (its first `searchable`), or null: then the options cannot be searched. */
  readonly search: string | null;
}

export interface UiField {
  readonly name: string;
  readonly kind: UiKind;
  readonly nullable: boolean;
  readonly hasDefault: boolean;
  /** Must be filled in the form: not nullable. (A default only prefills it.) */
  readonly required: boolean;
  readonly hidden: boolean;
  readonly min: number | null;
  readonly max: number | null;
  readonly values: readonly string[];
  readonly default: string | number | boolean | null | undefined;
  readonly relation: UiRelation | null;
  /** TypeScript type of the value as the API returns it (without `| null`). */
  readonly tsType: string;
}

export interface UiModel {
  readonly info: ModelInfo;
  readonly name: string; // Reserva
  /** Folder and AppModule name: the resource (`reservas`). */
  readonly module: string;
  /** camelCase of the module, for identifiers: `reservas`, `servicioExtras`. */
  readonly moduleId: string;
  /** The SPA path the module mounts at. */
  readonly base: string;
  /** API path of the resource: `/api/reservas` (the backend's `r.resource` under `/api`). */
  readonly apiPath: string;
  /** Every field with a label: belongs_to keys first, then the model's own (readonly ones too). */
  readonly all: readonly UiField[];
  /** Every editable field, in fillable order (belongs_to keys first). Never a `readonly` one. */
  readonly fields: readonly UiField[];
  /** Fields the API returns (not hidden). */
  readonly visible: readonly UiField[];
  /** Columns of the list: visible, without long text or json. */
  readonly columns: readonly UiField[];
  /** Field `?q` searches (the backend's first `searchable`), or null. */
  readonly search: string | null;
  readonly locales: readonly Locale[];
  readonly fallback: Locale;
  has(action: ActionName): boolean;
}

/** Translation key under the module's namespace. */
export const key = (m: UiModel, rest: string): string => `web.${m.module}.${rest}`;
export const fieldKey = (m: UiModel, f: string): string => key(m, `fields.${f}`);

export function hasUi(spec: ModelSpec): boolean {
  return spec.ui !== false;
}

export function appLocales(app: AppSpec): Locale[] {
  const ls = (app.locales ?? ['es', 'en']).filter((l): l is Locale => l === 'es' || l === 'en');
  return ls.length === 0 ? ['es', 'en'] : [...new Set(ls)];
}

/** `ServicioExtra` → `Servicio extra`; `cliente_id` → `Cliente`. */
export function humanize(name: string): string {
  const w = words(name.replace(/_id$/, ''));
  const text = w.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function camelOf(kebabName: string): string {
  return kebabName.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

const KIND: Readonly<Record<Field['type'], UiKind>> = {
  string: 'text',
  text: 'textarea',
  email: 'email',
  url: 'url',
  phone: 'tel',
  uuid: 'text',
  integer: 'integer',
  bigint: 'integer',
  boolean: 'checkbox',
  date: 'date',
  datetime: 'datetime',
  json: 'json',
  money: 'money',
  enum: 'enum',
};

const STRINGY: readonly Field['type'][] = ['string', 'email', 'url', 'phone', 'uuid', 'text'];

function tsTypeOf(kind: UiKind, values: readonly string[]): string {
  switch (kind) {
    case 'integer':
    case 'money':
    case 'relation':
      return 'number';
    case 'checkbox':
      return 'boolean';
    case 'json':
      return 'unknown';
    case 'enum':
      return values.map((v) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`).join(' | ');
    default:
      return 'string';
  }
}

function labelFieldOf(app: AppSpec, model: string): string | null {
  const spec = app.models[model];
  if (!spec) return null;
  const searchable = spec.searchable?.[0];
  if (searchable !== undefined) return searchable;
  const info = modelInfo(app, model, spec);
  return info.fields.find((f) => STRINGY.includes(f.type) && !f.hidden)?.name ?? null;
}

export function uiModel(app: AppSpec, name: string, spec: ModelSpec): UiModel {
  const info = modelInfo(app, name, spec);
  const locales = appLocales(app);
  const fallback = locales[0] ?? 'es';

  const relations: UiField[] = info.belongsTo
    .filter((b) => b.foreignKey !== info.owner)
    .map((b) => {
      const related = b.model === USER_MODEL ? null : (app.models[b.model] ?? null);
      const relatedInfo = related === null ? null : modelInfo(app, b.model, related);
      return {
        name: b.foreignKey,
        kind: 'relation',
        nullable: false,
        hasDefault: false,
        required: true,
        hidden: false,
        min: null,
        max: null,
        values: [],
        default: undefined,
        relation: {
          model: b.model,
          path: `/api/${relatedInfo?.resource ?? ''}`,
          labelField: related === null ? null : labelFieldOf(app, b.model),
          loadable: relatedInfo !== null && relatedInfo.actions.includes('index'),
          search: relatedInfo?.searchable[0] ?? null,
        },
        tsType: 'number',
      } satisfies UiField;
    });

  const own: UiField[] = info.fields.map((f) => {
    const kind = KIND[f.type];
    return {
      name: f.name,
      kind,
      nullable: f.nullable,
      hasDefault: f.default !== undefined,
      required: !f.nullable,
      hidden: f.hidden,
      min: f.min,
      max: f.max,
      values: f.values,
      default: f.default,
      relation: null,
      tsType: tsTypeOf(kind, f.values),
    };
  });

  const all = [...relations, ...own];
  const serverOnly = new Set(info.readonly);
  const fields = all.filter((f) => !serverOnly.has(f.name));
  const visible = all.filter((f) => !f.hidden);
  const module = info.resource;
  return {
    info,
    name,
    module,
    moduleId: camelOf(module),
    base: `/app/${module}`,
    apiPath: `/api/${module}`,
    all,
    fields,
    visible,
    // Own fields first (the first one links to the record), then belongs_to keys.
    columns: [...visible.filter((f) => f.kind !== 'relation'), ...visible.filter((f) => f.kind === 'relation')].filter((f) => f.kind !== 'textarea' && f.kind !== 'json'),
    search: info.searchable[0] ?? null,
    locales,
    fallback,
    has: (a) => info.actions.includes(a),
  };
}

/** Every model with a UI, in spec order. */
export function uiModels(app: AppSpec): UiModel[] {
  return Object.entries(app.models)
    .filter(([, s]) => hasUi(s))
    .map(([n, s]) => uiModel(app, n, s));
}
