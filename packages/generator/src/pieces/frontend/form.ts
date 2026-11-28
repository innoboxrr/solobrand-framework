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

const loadable = (f: UiField): boolean => f.kind === 'relation' && f.relation?.loadable === true;

/** Which kit control a field renders as. */
function controlOf(f: UiField): 'Checkbox' | 'Select' | 'Textarea' | 'Input' {
  if (f.kind === 'checkbox') return 'Checkbox';
  if (f.kind === 'enum' || loadable(f)) return 'Select';
  if (f.kind === 'textarea' || f.kind === 'json') return 'Textarea';
  return 'Input';
}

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

const searchState = (f: UiField): string => `${camel(f.name)}Search`;
const setSearch = (f: UiField): string => `set${camel(f.name).charAt(0).toUpperCase()}${camel(f.name).slice(1)}Search`;

/** Kit controls only: Input / Textarea / Select / Checkbox, each labelled through the kit's Field. */
function control(m: UiModel, f: UiField): Lines {
  const n = f.name;
  const value = `values[${q(n)}] ?? ''`;
  const label = `t(${q(fieldKey(m, n))})`;
  const common = [`  name=${JSON.stringify(n)}`, `  value={${value}}`, `  onChange={(e) => set(${q(n)}, e.target.value)}`, `  error={problem(${q(n)})}`];
  const req = f.required ? '  required' : null;
  switch (f.kind) {
    case 'checkbox':
      return [
        '<Checkbox',
        `  label={${label}}`,
        `  name=${JSON.stringify(n)}`,
        `  checked={values[${q(n)}] === 'true'}`,
        `  onChange={(e) => set(${q(n)}, e.target.checked ? 'true' : 'false')}`,
        `  error={problem(${q(n)})}`,
        '/>',
      ];
    case 'enum':
      return [
        '<Select',
        `  label={${label}}`,
        ...common,
        `  placeholder={t(${q(f.required ? 'web.crud.choose' : 'web.crud.none')})}`,
        `  options={${optionsName(f)}.map((o) => ({ value: o, label: t(\`${key(m, `enum.${n}`)}.\${o}\`) }))}`,
        req,
        '/>',
      ];
    case 'textarea':
    case 'json':
      return [
        '<Textarea',
        `  label={${label}}`,
        ...common,
        `  rows={${f.kind === 'json' ? 6 : 4}}`,
        f.kind === 'json' ? '  className="font-mono"' : null,
        f.kind === 'textarea' && f.max !== null ? `  maxLength={${f.max}}` : null,
        req,
        '/>',
      ];
    default:
      break;
  }
  if (f.kind === 'relation' && f.relation?.loadable === true) {
    return [
      f.relation.search === null
        ? null
        : [
            '<Input',
            `  label={t('web.crud.search_options', { field: ${label} })}`,
            `  name=${JSON.stringify(`${n}_search`)}`,
            '  type="search"',
            `  value={${searchState(f)}}`,
            `  onChange={(e) => ${setSearch(f)}(e.target.value)}`,
            '/>',
          ],
      '<Select',
      `  label={${label}}`,
      ...common,
      "  placeholder={t('web.crud.choose')}",
      `  options={${relationOptions(f)}}`,
      req,
      '/>',
    ];
  }
  const attrs: string[] = [];
  if (f.kind === 'integer') {
    attrs.push('step={1}', 'inputMode="numeric"');
    if (f.min !== null) attrs.push(`min={${f.min}}`);
    if (f.max !== null) attrs.push(`max={${f.max}}`);
  } else if (f.kind === 'relation') {
    attrs.push('step={1}', 'min={1}', 'inputMode="numeric"');
  } else if (f.kind === 'money') {
    attrs.push('step="0.01"', 'inputMode="decimal"');
  } else if (f.kind === 'datetime') {
    attrs.push('step={1}'); // seconds stay: an untouched form saves the same instant
  } else if (f.kind === 'text' || f.kind === 'email' || f.kind === 'url' || f.kind === 'tel') {
    if (f.min !== null) attrs.push(`minLength={${f.min}}`);
    if (f.max !== null) attrs.push(`maxLength={${f.max}}`);
  }
  return ['<Input', `  label={${label}}`, `  name=${JSON.stringify(n)}`, `  type=${JSON.stringify(INPUT_TYPE[f.kind] ?? 'text')}`, ...common.slice(1), ...attrs.map((a) => `  ${a}`), req, '/>'];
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
  const relations = m.fields.filter(loadable);
  const searched = relations.filter((f) => f.relation?.search !== null);
  const controls = [...m.fields.map(controlOf), ...(searched.length > 0 ? ['Input'] : [])];
  const enums = m.fields.filter((f) => f.kind === 'enum');
  const after = m.has('show') ? (r: string): string => `navigate(\`\${${path}}/\${${r}.id}\`)` : (): string => `navigate(${path})`;

  const readers = [...new Set(m.fields.map((f) => reader(f).fn))];
  const formatValues = [...readers, ...(m.fields.some((f) => f.kind === 'money') && edit ? ['fromCents'] : []), ...(m.fields.some((f) => f.kind === 'datetime') && edit ? ['toDateTimeLocal'] : [])];
  const kit = ['Alert', 'Button', ...controls, ...(create || edit ? ['Card'] : []), ...(edit ? ['EmptyState'] : [])];
  const reactValues = ['useState', ...(edit ? ['useEffect'] : [])];
  const router = ['useNavigate', ...(edit ? ['useParams'] : [])];
  const support = ['errorsOf', 't', 'translate', 'useFailure', ...(relations.length > 0 ? ['useOptions'] : [])];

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
    importLine('react', reactValues, ['FormEvent']),
    importLine('react-router-dom', router),
    importLine('../format.js', formatValues, ['Values']),
    importLine('../support.js', support, ['Errors']),
    importLine('./api.js', [...(create || edit ? [api, path] : [])], [m.name, input]),
    '',
    ...enums.map((f) => `const ${optionsName(f)} = [${f.values.map((v) => q(v)).join(', ')}] as const;`),
    enums.length > 0 ? '' : null,
    '/** Fields this form shows: a server error on any other goes to the form-level alert. */',
    'const SHOWN: readonly string[] = [',
    ...m.fields.map((f) => `  ${q(f.name)},`),
    '  // @hueco form.shown',
    '  // @fin-hueco',
    '];',
    '',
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
    '  const [failed, setFailed] = useState<readonly string[]>([]);',
    '  const [busy, setBusy] = useState(false);',
    '  const fail = useFailure();',
    ...searched.map((f) => `  const [${searchState(f)}, ${setSearch(f)}] = useState('');`),
    ...relations.map(
      (f) =>
        `  const ${relationOptions(f)} = useOptions(${q(f.relation?.path ?? '')}, ${lit(f.relation?.labelField ?? null)}, ${f.relation?.search === null ? "''" : searchState(f)}, values[${q(f.name)}] ?? '');`,
    ),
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
    '    setFailed([]);',
    '    if (Object.keys(problems).length > 0) return;',
    '    setBusy(true);',
    '    try {',
    '      onSaved(await submit(input));',
    '    } catch (err: unknown) {',
    '      const fields = errorsOf(err);',
    '      if (Object.keys(fields).length === 0) {',
    '        const message = fail(err);',
    '        setFailed(message === null ? [] : [message]);',
    '        return;',
    '      }',
    '      const shown: Record<string, string> = {};',
    '      const others: string[] = [];',
    '      for (const [name, message] of Object.entries(fields)) {',
    '        if (SHOWN.includes(name)) shown[name] = message;',
    '        else others.push(translate(message));',
    '      }',
    '      setErrors(shown);',
    '      setFailed(others);',
    '    } finally {',
    '      setBusy(false);',
    '    }',
    '  };',
    '',
    '  return (',
    '    <form className="space-y-4" noValidate onSubmit={(e) => void onSubmit(e)}>',
    '      {failed.length === 0 ? null : (',
    '        <Alert tone="danger">',
    '          {failed.length === 1 ? (',
    '            failed[0]',
    '          ) : (',
    '            <ul className="list-disc pl-4">',
    '              {failed.map((message) => (',
    '                <li key={message}>{message}</li>',
    '              ))}',
    '            </ul>',
    '          )}',
    '        </Alert>',
    '      )}',
    ...fieldLines,
    '      {/* @hueco form.fields */}',
    '      {/* @fin-hueco */}',
    '      <div className="flex justify-end gap-2">',
    '        <Button type="button" variant="secondary" onClick={onCancel}>',
    "          {t('web.crud.cancel')}",
    '        </Button>',
    '        <Button type="submit" loading={busy}>',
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
          '  const fail = useFailure();',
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
          '        if (!alive) return;',
          '        const message = fail(e);',
          '        if (message !== null) setError(message);',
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
