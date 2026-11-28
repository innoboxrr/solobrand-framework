/** `List<Name>Page.tsx`: a paginated table, search over `searchable`, empty state, delete with confirmation. */
import type { GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, render, type Lines } from '../backend/code.js';
import { apiName, pathName } from './api.js';
import { display, label, needs } from './display.js';
import { canEdit } from './form.js';
import { key, type UiModel } from './ui.js';

export const listPage = (m: UiModel): string => `List${m.name}Page`;

export function listFile(m: UiModel): GeneratedFile {
  const api = apiName(m);
  const path = pathName(m);
  const show = m.has('show');
  const edit = canEdit(m);
  const destroy = m.has('destroy');
  const create = m.has('store');
  const search = m.search !== null;
  const n = needs(m, m.columns);
  const kit = ['Button', 'Card', 'EmptyState', 'Table', ...(n.badge ? ['Badge'] : []), ...(destroy ? ['Modal'] : []), ...(search ? ['Input'] : [])];
  const router = ['useSearchParams', ...(show ? ['Link'] : []), ...(create || edit ? ['useNavigate'] : [])];

  const cell = (expr: string, first: boolean): string =>
    first && show ? `cell: (row) => <Link className="text-brand hover:underline" to={\`\${${path}}/\${row.id}\`}>{${expr}}</Link>` : `cell: (row) => ${expr}`;
  const columns: Lines = m.columns.map((f, i) => {
    const d = display(m, f, 'row');
    return `    { key: '${f.name}', label: ${label(m, f)}, ${cell(d.expr, i === 0)} },`;
  });

  const rowActions: Lines =
    edit || destroy
      ? [
          '                <td className="whitespace-nowrap text-right">',
          '                  <div className="flex justify-end gap-2">',
          '                    {/* @hueco list.row-actions */}',
          '                    {/* @fin-hueco */}',
          edit ? `                    <Button variant="secondary" onClick={() => navigate(\`\${${path}}/\${row.id}/edit\`)}>{t('web.crud.edit')}</Button>` : null,
          destroy ? `                    <Button variant="danger" onClick={() => setDeleting(row)}>{t('web.crud.delete')}</Button>` : null,
          '                  </div>',
          '                </td>',
        ]
      : ['                {/* @hueco list.row-actions */}', '                {/* @fin-hueco */}'];

  const lines: Lines = [
    GENERATED_HEADER,
    importLine('@solobrand/react', kit),
    importLine('react', ['useEffect', 'useState'], search ? ['FormEvent', 'ReactNode'] : ['ReactNode']),
    importLine('react-router-dom', router),
    n.locale ? "import { currentLocale } from '../../i18n.js';" : null,
    n.helpers.length > 0 ? importLine('../format.js', n.helpers) : null,
    "import { failure, t, type Page } from '../support.js';",
    importLine('./api.js', [api, ...(show || create || edit ? [path] : [])], [m.name]),
    '',
    'interface Column {',
    '  readonly key: string;',
    '  readonly label: string;',
    `  readonly cell: (row: ${m.name}) => ReactNode;`,
    '}',
    '',
    `function columns(): readonly Column[] {`,
    '  return [',
    ...columns,
    '    // @hueco list.columns',
    '    // @fin-hueco',
    '  ];',
    '}',
    '',
    `export function ${listPage(m)}() {`,
    '  const [params, setParams] = useSearchParams();',
    "  const page = Math.max(1, Math.trunc(Number(params.get('page') ?? '1')) || 1);",
    search ? "  const q = params.get('q') ?? '';" : null,
    search ? '  const [draft, setDraft] = useState(q);' : null,
    `  const [result, setResult] = useState<Page<${m.name}> | null>(null);`,
    '  const [error, setError] = useState<string | null>(null);',
    destroy ? `  const [deleting, setDeleting] = useState<${m.name} | null>(null);` : null,
    destroy ? '  const [reload, setReload] = useState(0);' : null,
    create || edit ? '  const navigate = useNavigate();' : null,
    '',
    '  useEffect(() => {',
    '    let alive = true;',
    '    setError(null);',
    `    ${api}`,
    `      .list({ page${search ? ", q: q === '' ? undefined : q" : ''} })`,
    '      .then((r) => {',
    '        if (alive) setResult(r);',
    '      })',
    '      .catch((e: unknown) => {',
    '        if (alive) setError(failure(e));',
    '      });',
    '    return () => {',
    '      alive = false;',
    '    };',
    `  }, [page${search ? ', q' : ''}${destroy ? ', reload' : ''}]);`,
    '',
    '  const go = (next: number): void => {',
    '    const p = new URLSearchParams(params);',
    "    p.set('page', String(next));",
    '    setParams(p);',
    '  };',
    search
      ? [
          '',
          '  const onSearch = (e: FormEvent<HTMLFormElement>): void => {',
          '    e.preventDefault();',
          '    const p = new URLSearchParams();',
          "    if (draft.trim() !== '') p.set('q', draft.trim());",
          '    setParams(p);',
          '  };',
        ]
      : null,
    destroy
      ? [
          '',
          '  const confirmDelete = async (): Promise<void> => {',
          '    if (deleting === null) return;',
          '    try {',
          `      await ${api}.destroy(deleting.id);`,
          '      setDeleting(null);',
          '      setReload((n) => n + 1);',
          '    } catch (e: unknown) {',
          '      setDeleting(null);',
          '      setError(failure(e));',
          '    }',
          '  };',
        ]
      : null,
    '',
    '  const cols = columns();',
    '  return (',
    '    <section className="space-y-4">',
    '      <header className="flex flex-wrap items-center justify-between gap-2">',
    `        <h1 className="text-2xl font-semibold">{t('${key(m, 'title')}')}</h1>`,
    '        <div className="flex flex-wrap gap-2">',
    '          {/* @hueco list.actions */}',
    '          {/* @fin-hueco */}',
    create ? `          <Button onClick={() => navigate(\`\${${path}}/new\`)}>{t('web.crud.create')}</Button>` : null,
    '        </div>',
    '      </header>',
    search
      ? [
          '      <form role="search" className="flex gap-2" onSubmit={onSearch}>',
          `        <Input label={t('web.crud.search')} name="q" type="search" value={draft} onChange={(e) => setDraft(e.target.value)} />`,
          `        <Button type="submit" variant="secondary">{t('web.crud.search')}</Button>`,
          '      </form>',
        ]
      : null,
    '      {error !== null ? (',
    '        <p role="alert" className="text-danger text-sm">',
    '          {error}',
    '        </p>',
    '      ) : null}',
    '      {result === null ? (',
    "        error === null ? <p className=\"text-muted text-sm\">{t('web.crud.loading')}</p> : null",
    '      ) : result.data.length === 0 ? (',
    '        <EmptyState',
    search
      ? "          title={q === '' ? t('web.crud.empty_title') : t('web.crud.empty_search', { q })}"
      : "          title={t('web.crud.empty_title')}",
    create ? "          description={t('web.crud.empty_description')}" : null,
    create ? `          action={<Button onClick={() => navigate(\`\${${path}}/new\`)}>{t('web.crud.create')}</Button>}` : null,
    '        />',
    '      ) : (',
    '        <Card>',
    '          <Table>',
    '            <thead>',
    '              <tr>',
    '                {cols.map((c) => (',
    '                  <th key={c.key} scope="col">',
    '                    {c.label}',
    '                  </th>',
    '                ))}',
    edit || destroy ? "                <th scope=\"col\" className=\"text-right\">{t('web.crud.actions')}</th>" : null,
    '              </tr>',
    '            </thead>',
    '            <tbody>',
    '              {result.data.map((row) => (',
    '                <tr key={row.id}>',
    '                  {cols.map((c) => (',
    '                    <td key={c.key}>{c.cell(row)}</td>',
    '                  ))}',
    ...rowActions.map((l) => (l === null || typeof l !== 'string' ? l : `  ${l}`)),
    '                </tr>',
    '              ))}',
    '            </tbody>',
    '          </Table>',
    '          <footer className="text-muted flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">',
    "            <span>{t('web.crud.total', { total: result.meta.total })}</span>",
    '            <div className="flex items-center gap-2">',
    "              <Button variant=\"secondary\" disabled={result.meta.page <= 1} onClick={() => go(result.meta.page - 1)}>",
    "                {t('web.crud.previous')}",
    '              </Button>',
    "              <span>{t('web.crud.page', { page: result.meta.page, pages: Math.max(1, result.meta.lastPage) })}</span>",
    "              <Button variant=\"secondary\" disabled={result.meta.page >= result.meta.lastPage} onClick={() => go(result.meta.page + 1)}>",
    "                {t('web.crud.next')}",
    '              </Button>',
    '            </div>',
    '          </footer>',
    '        </Card>',
    '      )}',
    destroy
      ? [
          `      <Modal open={deleting !== null} title={t('web.crud.confirm_delete_title')} onClose={() => setDeleting(null)}>`,
          "        <p className=\"text-sm\">{t('web.crud.confirm_delete')}</p>",
          '        <div className="mt-4 flex justify-end gap-2">',
          "          <Button variant=\"secondary\" onClick={() => setDeleting(null)}>",
          "            {t('web.crud.cancel')}",
          '          </Button>',
          "          <Button variant=\"danger\" onClick={() => void confirmDelete()}>",
          "            {t('web.crud.delete')}",
          '          </Button>',
          '        </div>',
          '      </Modal>',
        ]
      : null,
    '    </section>',
    '  );',
    '}',
  ];
  return { path: `web/src/modules/${m.module}/${listPage(m)}.tsx`, contents: render(lines), kind: 'generated', generator: 'react' };
}
