/**
 * `<Name>Form.tsx`: the form (inputs from the spec), plus the create and edit
 * pages that mount it. Money is typed in major units and sent as integer
 * cents; datetimes are typed in local time and sent as UTC ISO.
 */
import type { GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, lit, q, render, type Lines } from '../backend/code.js';
import { apiName, inputName, pathName } from './api.js';
import { fromCentsLiteral } from './money.js';
import { camel } from '../backend/naming.js';
import { fieldKey, key, type UiField, type UiModel } from './ui.js';

export const formName = (m: UiModel): string => `${m.name}Form`;
export const createPage = (m: UiModel): string => `Create${m.name}Page`;
export const editPage = (m: UiModel): string => `Edit${m.name}Page`;

/** Edit needs to load the row first, so it takes both actions. */
export const canEdit = (m: UiModel): boolean => m.has('update') && m.has('show');
export const hasForm = (m: UiModel): boolean => m.has('store') || canEdit(m);

const optionsName = (f: UiField): string => `${f.name.toUpperCase()}_OPTIONS`;
const relationOptions = (f: UiField): string => `${camel(f.name)}Options`;

/** Native controls (textarea, select, checkbox) go through the local `Field` wrapper; the rest are kit `Input`s. */
const isNative = (f: UiField): boolean => f.kind === 'textarea' || f.kind === 'json' || f.kind === 'enum' || f.kind === 'checkbox' || (f.kind === 'relation' && f.relation?.loadable === true);

function reader(f: UiField): { fn: string; call: string } {
  const n = q(f.name);
  const opt = f.nullable;
  switch (f.kind) {
    case 'integer':
    case 'relation':
      return opt ? { fn: 'intOrNull', call: `intOrNull(values, ${n}, problems)` } : { fn: 'int', call: `int(values, ${n}, problems)` };
    case 'money':
      return opt ? { fn: 'centsOrNull', call: `centsOrNull(values, ${n}, problems)` } : { fn: 'cents', call: `cents(values, ${n}, problems)` };
    case 'datetime':
      return opt ? { fn: 'dateTimeOrNull', call: `dateTimeOrNull(values, ${n}, problems)` } : { fn: 'dateTime', call: `dateTime(values, ${n}, problems)` };
    case 'checkbox':
      return { fn: 'bool', call: `bool(values, ${n})` };
    case 'json':
      return opt ? { fn: 'jsonOrNull', call: `jsonOrNull(values, ${n}, problems)` } : { fn: 'json', call: `json(values, ${n}, problems)` };
    case 'enum':
      return opt
        ? { fn: 'choiceOrNull', call: `choiceOrNull(values, ${n}, ${optionsName(f)}, problems)` }
        : { fn: 'choice', call: `choice(values, ${n}, ${optionsName(f)}, problems)` };
    default:
      return opt ? { fn: 'strOrNull', call: `strOrNull(values, ${n})` } : { fn: 'str', call: `str(values, ${n}, problems)` };
  }
}

/** The string an input starts with when there is no record: the spec default, or empty. */
function initial(f: UiField): string {
  const d = f.default;
  if (f.kind === 'checkbox') return d === true || d === 'true' || d === 1 ? 'true' : 'false';
  if (d === undefined || d === null) return '';
  if (f.kind === 'money' && typeof d === 'number') return fromCentsLiteral(d);
  return String(d);
}

/** The string an input holds for `record.<field>`. */
function fromRecord(f: UiField): string {
  const v = `record.${f.name}`;
  let conv: string;
  switch (f.kind) {
    case 'money':
      conv = `fromCents(${v})`;
      break;
    case 'datetime':
      conv = `toDateTimeLocal(${v})`;
      break;
    case 'date':
      conv = `${v}.slice(0, 10)`;
      break;
    case 'json':
      conv = `JSON.stringify(${v}, null, 2)`;
      break;
    case 'checkbox':
    case 'integer':
    case 'relation':
      conv = `String(${v})`;
      break;
    default:
      conv = v;
  }
  return f.nullable ? `${v} === null ? '' : ${conv}` : conv;
}

const INPUT_TYPE: Partial<Record<UiField['kind'], string>> = {
  text: 'text',
  email: 'email',
  url: 'url',
  tel: 'tel',
  integer: 'number',
  relation: 'number',
  money: 'number',
  date: 'date',
  datetime: 'datetime-local',
};

const CONTROL = 'border-line bg-raised w-full rounded-md border px-3 py-2';

function control(m: UiModel, f: UiField): Lines {
  const n = f.name;
  const value = `values[${q(n)}] ?? ''`;
  const label = `t(${q(fieldKey(m, n))})`;
  const req = f.required ? ' required' : '';
  const invalid = `aria-invalid={errors[${q(n)}] !== undefined}`;
  if (!isNative(f)) {
    const attrs: string[] = [];
    if (f.kind === 'integer') {
      attrs.push('step={1}', 'inputMode="numeric"');
      if (f.min !== null) attrs.push(`min={${f.min}}`);
      if (f.max !== null) attrs.push(`max={${f.max}}`);
    } else if (f.kind === 'relation') {
      attrs.push('step={1}', 'min={1}', 'inputMode="numeric"');
    } else if (f.kind === 'money') {
      attrs.push('step="0.01"', 'inputMode="decimal"');
    } else if (f.kind === 'text' || f.kind === 'email' || f.kind === 'url' || f.kind === 'tel') {
      if (f.min !== null) attrs.push(`minLength={${f.min}}`);
      if (f.max !== null) attrs.push(`maxLength={${f.max}}`);
    }
    return [
      '<Input',
      `  label={${label}}`,
      `  name=${JSON.stringify(n)}`,
      `  type=${JSON.stringify(INPUT_TYPE[f.kind] ?? 'text')}`,
      `  value={${value}}`,
      `  onChange={(e) => set(${q(n)}, e.target.value)}`,
      `  error={problem(${q(n)})}`,
      ...attrs.map((a) => `  ${a}`),
      f.required ? '  required' : null,
      '/>',
    ];
  }
  const open = `<Field label={${label}} error={problem(${q(n)})}>`;
  switch (f.kind) {
    case 'checkbox':
      return [
        `<label className="flex items-center gap-2 text-sm">`,
        `  <input type="checkbox" name=${JSON.stringify(n)} checked={values[${q(n)}] === 'true'} onChange={(e) => set(${q(n)}, e.target.checked ? 'true' : 'false')} />`,
        `  <span className="font-medium">{${label}}</span>`,
        '</label>',
      ];
    case 'enum':
      return [
        open,
        `  <select name=${JSON.stringify(n)} className="${CONTROL}" value={${value}} onChange={(e) => set(${q(n)}, e.target.value)} ${invalid}${req}>`,
        `    <option value="">{t(${q(f.required ? 'web.crud.choose' : 'web.crud.none')})}</option>`,
        `    {${optionsName(f)}.map((o) => (`,
        '      <option key={o} value={o}>',
        `        {t(\`${key(m, `enum.${n}`)}.\${o}\`)}`,
        '      </option>',
        '    ))}',
        '  </select>',
        '</Field>',
      ];
    case 'relation':
      return [
        open,
        `  <select name=${JSON.stringify(n)} className="${CONTROL}" value={${value}} onChange={(e) => set(${q(n)}, e.target.value)} ${invalid}${req}>`,
        "    <option value=\"\">{t('web.crud.choose')}</option>",
        `    {${relationOptions(f)}.map((o) => (`,
        '      <option key={o.value} value={String(o.value)}>',
        '        {o.label}',
        '      </option>',
        '    ))}',
        '  </select>',
        '</Field>',
      ];
    default: // textarea, json
      return [
        open,
        `  <textarea name=${JSON.stringify(n)} className="${CONTROL}${f.kind === 'json' ? ' font-mono' : ''}" rows={${f.kind === 'json' ? 6 : 4}} value={${value}} onChange={(e) => set(${q(n)}, e.target.value)} ${invalid}${req}${f.kind === 'textarea' && f.max !== null ? ` maxLength={${f.max}}` : ''} />`,
        '</Field>',
      ];
  }
}

function indentBy(lines: Lines, pad: string): Lines {
  return lines.map((l) => (typeof l === 'string' ? (l === '' ? '' : pad + l) : l));
}

export function formFile(m: UiModel): GeneratedFile {
  const api = apiName(m);
  const path = pathName(m);
  const input = inputName(m);
  const form = formName(m);
  const create = m.has('store');
  const edit = canEdit(m);
  const hidden = m.fields.filter((f) => f.hidden);
  const editing = hidden.length > 0;
  const natives = m.fields.some(isNative);
  const inputs = m.fields.some((f) => !isNative(f));
  const relations = m.fields.filter((f) => f.kind === 'relation' && f.relation?.loadable === true);
  const enums = m.fields.filter((f) => f.kind === 'enum');
  const after = m.has('show') ? (r: string): string => `navigate(\`\${${path}}/\${${r}.id}\`)` : (): string => `navigate(${path})`;

  const readers = [...new Set(m.fields.map((f) => reader(f).fn))];
  const formatValues = [...readers, ...(m.fields.some((f) => f.kind === 'money') && edit ? ['fromCents'] : []), ...(m.fields.some((f) => f.kind === 'datetime') && edit ? ['toDateTimeLocal'] : [])];
  const kit = ['Button', ...(create || edit ? ['Card'] : []), ...(edit ? ['EmptyState'] : []), ...(inputs ? ['Input'] : [])];
  const reactValues = ['useState', ...(edit ? ['useEffect'] : [])];
  const reactTypes = ['FormEvent', ...(natives ? ['ReactNode'] : [])];
  const router = ['useNavigate', ...(edit ? ['useParams'] : [])];
  const support = ['errorsOf', 'failure', 't', 'translate', ...(relations.length > 0 ? ['useOptions'] : [])];

  const valuesLines: Lines = m.fields.map((f) => {
    const init = q(initial(f));
    if (f.hidden || !edit) return `    ${f.name}: ${init},`;
    return `    ${f.name}: record === undefined ? ${init} : ${fromRecord(f)},`;
  });

  const inputLines: Lines = m.fields.map((f) => {
    const call = reader(f).call;
    if (f.hidden) return `    ...(editing && (values[${q(f.name)}] ?? '') === '' ? {} : { ${f.name}: ${call} }),`;
    return `    ${f.name}: ${call},`;
  });

  const fieldLines: Lines = m.fields.flatMap((f) => indentBy(control(m, f), '      '));

  const lines: Lines = [
    GENERATED_HEADER,
    importLine('@solobrand/react', kit),
    importLine('react', reactValues, reactTypes),
    importLine('react-router-dom', router),
    importLine('../format.js', formatValues, ['Values']),
    importLine('../support.js', support, ['Errors']),
    importLine('./api.js', [...(create || edit ? [api, path] : [])], [m.name, input]),
    '',
    ...enums.map((f) => `const ${optionsName(f)} = [${f.values.map((v) => q(v)).join(', ')}] as const;`),
    enums.length > 0 ? '' : null,
    natives
      ? [
          'function Field({ label, error, children }: { readonly label: string; readonly error: string | undefined; readonly children: ReactNode }) {',
          '  return (',
          '    <label className="block space-y-1 text-sm">',
          '      <span className="font-medium">{label}</span>',
          '      {children}',
          '      {error === undefined ? null : (',
          '        <span role="alert" className="text-danger block">',
          '          {error}',
          '        </span>',
          '      )}',
          '    </label>',
          '  );',
          '}',
          '',
        ]
      : null,
    `/** The strings the inputs start with: the record's values, or the spec defaults. */`,
    `function valuesOf(${edit ? '' : '_'}record: ${m.name} | undefined): Values {`,
    '  return {',
    ...valuesLines,
    '    // @hueco form.values',
    '    // @fin-hueco',
    '  };',
    '}',
    '',
    `/** Inputs → what the API takes (cents, UTC ISO), and the problems found on the way.${editing ? ' On edit, an empty hidden field is left as it is.' : ''} */`,
    `export function toInput(values: Values${editing ? ', editing: boolean' : ''}): { readonly input: ${input}; readonly problems: Errors } {`,
    '  const problems: Record<string, string> = {};',
    `  const input: ${input} = {`,
    ...inputLines,
    '  };',
    '  // @hueco form.payload',
    '  // @fin-hueco',
    '  return { input, problems };',
    '}',
    '',
    `export interface ${form}Props {`,
    `  readonly record?: ${m.name} | undefined;`,
    `  readonly submit: (input: ${input}) => Promise<${m.name}>;`,
    `  readonly onSaved: (record: ${m.name}) => void;`,
    '  readonly onCancel: () => void;',
    '}',
    '',
    `export function ${form}({ record, submit, onSaved, onCancel }: ${form}Props) {`,
    '  const [values, setValues] = useState<Values>(() => valuesOf(record));',
    '  const [errors, setErrors] = useState<Errors>({});',
    '  const [failed, setFailed] = useState<string | null>(null);',
    '  const [busy, setBusy] = useState(false);',
    ...relations.map((f) => `  const ${relationOptions(f)} = useOptions(${q(f.relation?.path ?? '')}, ${lit(f.relation?.labelField ?? null)});`),
    '',
    '  const set = (name: string, value: string): void => setValues((v) => ({ ...v, [name]: value }));',
    '  const problem = (name: string): string | undefined => {',
    '    const k = errors[name];',
    '    return k === undefined ? undefined : translate(k);',
    '  };',
    '',
    '  const onSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {',
    '    e.preventDefault();',
    `    const { input, problems } = toInput(values${editing ? ', record !== undefined' : ''});`,
    '    setErrors(problems);',
    '    setFailed(null);',
    '    if (Object.keys(problems).length > 0) return;',
    '    setBusy(true);',
    '    try {',
    '      onSaved(await submit(input));',
    '    } catch (err: unknown) {',
    '      const fields = errorsOf(err);',
    '      setErrors(fields);',
    '      if (Object.keys(fields).length === 0) setFailed(failure(err));',
    '    } finally {',
    '      setBusy(false);',
    '    }',
    '  };',
    '',
    '  return (',
    '    <form className="space-y-4" noValidate onSubmit={(e) => void onSubmit(e)}>',
    '      {failed === null ? null : (',
    '        <p role="alert" className="text-danger text-sm">',
    '          {failed}',
    '        </p>',
    '      )}',
    ...fieldLines,
    '      {/* @hueco form.fields */}',
    '      {/* @fin-hueco */}',
    '      <div className="flex justify-end gap-2">',
    '        <Button type="button" variant="secondary" onClick={onCancel}>',
    "          {t('web.crud.cancel')}",
    '        </Button>',
    '        <Button type="submit" disabled={busy}>',
    "          {busy ? t('web.crud.saving') : t('web.crud.save')}",
    '        </Button>',
    '      </div>',
    '    </form>',
    '  );',
    '}',
    create
      ? [
          '',
          `export function ${createPage(m)}() {`,
          '  const navigate = useNavigate();',
          '  return (',
          '    <section className="max-w-2xl space-y-4">',
          `      <h1 className="text-2xl font-semibold">{t('web.crud.create_title', { model: t('${key(m, 'singular')}') })}</h1>`,
          '      <Card>',
          `        <${form} submit={(input) => ${api}.create(input)} onSaved={(r) => ${after('r')}} onCancel={() => navigate(${path})} />`,
          '      </Card>',
          '    </section>',
          '  );',
          '}',
        ]
      : null,
    edit
      ? [
          '',
          `export function ${editPage(m)}() {`,
          "  const { id = '' } = useParams();",
          '  const navigate = useNavigate();',
          `  const [record, setRecord] = useState<${m.name} | null>(null);`,
          '  const [error, setError] = useState<string | null>(null);',
          '',
          '  useEffect(() => {',
          '    let alive = true;',
          '    setRecord(null);',
          '    setError(null);',
          `    ${api}`,
          '      .show(Number(id))',
          '      .then((r) => {',
          '        if (alive) setRecord(r);',
          '      })',
          '      .catch((e: unknown) => {',
          '        if (alive) setError(failure(e));',
          '      });',
          '    return () => {',
          '      alive = false;',
          '    };',
          '  }, [id]);',
          '',
          '  if (error !== null) {',
          '    return (',
          '      <EmptyState',
          '        title={error}',
          `        action={<Button variant="secondary" onClick={() => navigate(${path})}>{t('web.crud.back')}</Button>}`,
          '      />',
          '    );',
          '  }',
          "  if (record === null) return <p className=\"text-muted text-sm\">{t('web.crud.loading')}</p>;",
          '',
          '  return (',
          '    <section className="max-w-2xl space-y-4">',
          `      <h1 className="text-2xl font-semibold">{t('web.crud.edit_title', { model: t('${key(m, 'singular')}') })}</h1>`,
          '      <Card>',
          `        <${form}`,
          '          record={record}',
          `          submit={(input) => ${api}.update(record.id, input)}`,
          `          onSaved={(r) => navigate(\`\${${path}}/\${r.id}\`)}`,
          `          onCancel={() => navigate(\`\${${path}}/\${record.id}\`)}`,
          '        />',
          '      </Card>',
          '    </section>',
          '  );',
          '}',
        ]
      : null,
  ];
  return { path: `web/src/modules/${m.module}/${form}.tsx`, contents: render(lines), kind: 'generated', generator: 'react' };
}
