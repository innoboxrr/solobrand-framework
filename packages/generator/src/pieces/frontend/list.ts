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
  const kit = [...(create || edit || destroy || search ? ['Button'] : []), 'Card', 'EmptyState', 'Pagination', 'Table', 'Alert', ...(n.badge ? ['Badge'] : []), ...(destroy ? ['Modal'] : []), ...(search ? ['Input'] : [])];
  const router = ['useSearchParams', ...(show ? ['Link'] : []), ...(create || edit ? ['useNavigate'] : [])];

  const cell = (expr: string, first: boolean): string =>
    first && show ? `cell: (row) => <Link className="text-brand hover:underline" to={\`\${${path}}/\${row.id}\`}>{${expr}}</Link>` : `cell: (row) => ${expr}`;
  const columns: Lines = m.columns.map((f, i) => `    { key: '${f.name}', header: ${label(m, f)}, ${cell(display(m, f, 'row').expr, i === 0)} },`);

  const actionsColumn: Lines =
    edit || destroy
      ? [
          '    {',
          "      key: 'actions',",
          "      header: t('web.crud.actions'),",
          "      align: 'end',",
          '      cell: (row) => (',
          '        <div className="flex justify-end gap-2">',
          '          {/* @hueco list.row-actions */}',
          '          {/* @fin-hueco */}',
          edit
            ? [
                `          <Button size="sm" variant="secondary" onClick={() => actions.edit(row)}>`,
                "            {t('web.crud.edit')}",
                '          </Button>',
              ]
            : null,
          destroy
            ? [
                '          <Button size="sm" variant="danger" onClick={() => actions.remove(row)}>',
                "            {t('web.crud.delete')}",
                '          </Button>',
              ]
            : null,
          '        </div>',
          '      ),',
          '    },',
        ]
      : [];

  const actionFns = [...(edit ? ['edit'] : []), ...(destroy ? ['remove'] : [])];

  const lines: Lines = [
    GENERATED_HEADER,
    importLine('@solobrand/react', kit, ['TableColumn']),
    importLine('react', ['useEffect', 'useState'], search ? ['FormEvent'] : []),
    importLine('react-router-dom', router),
    n.locale ? "import { currentLocale } from '../../i18n.js';" : null,
    n.helpers.length > 0 ? importLine('../format.js', n.helpers) : null,
    "import { t, useFailure, type Page } from '../support.js';",
    importLine('./api.js', [api, ...(show || create || edit ? [path] : [])], [m.name]),
    '',
    actionFns.length > 0 ? `interface RowActions {\n${actionFns.map((a) => `  readonly ${a}: (row: ${m.name}) => void;`).join('\n')}\n}` : null,
    actionFns.length > 0 ? '' : null,
    `function columns(${actionFns.length > 0 ? 'actions: RowActions' : ''}): readonly TableColumn<${m.name}>[] {`,
    '  return [',
    ...columns,
    '    // @hueco list.columns',
    '    // @fin-hueco',
    actionsColumn,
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
    destroy ? '  const [removing, setRemoving] = useState(false);' : null,
    destroy ? '  const [reload, setReload] = useState(0);' : null,
    create || edit ? '  const navigate = useNavigate();' : null,
    '  const fail = useFailure();',
    '',
    '  const go = (next: number, replace = false): void => {',
    '    const p = new URLSearchParams(params);',
    "    p.set('page', String(next));",
    '    setParams(p, { replace });',
    '  };',
    '',
    '  useEffect(() => {',
    '    let alive = true;',
    '    setError(null);',
    `    ${api}`,
    `      .list({ page${search ? ", q: q === '' ? undefined : q" : ''} })`,
    '      .then((r) => {',
    '        if (!alive) return;',
    '        // Past the last page (a bookmark, rows deleted elsewhere): go to the last one that has rows.',
    '        if (r.data.length === 0 && r.meta.total > 0 && r.meta.lastPage >= 1 && page > r.meta.lastPage) {',
    '          go(r.meta.lastPage, true);',
    '          return;',
    '        }',
    '        setResult(r);',
    '      })',
    '      .catch((e: unknown) => {',
    '        if (!alive) return;',
    '        const message = fail(e);',
    '        if (message !== null) setError(message);',
    '      });',
    '    return () => {',
    '      alive = false;',
    '    };',
    `  }, [page${search ? ', q' : ''}${destroy ? ', reload' : ''}]);`,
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
          '    if (deleting === null || removing) return;',
          '    setRemoving(true);',
          '    try {',
          `      await ${api}.destroy(deleting.id);`,
          '      setDeleting(null);',
          '      setReload((n) => n + 1);',
          '    } catch (e: unknown) {',
          '      setDeleting(null);',
          '      const message = fail(e);',
          '      if (message !== null) setError(message);',
          '    } finally {',
          '      setRemoving(false);',
          '    }',
          '  };',
        ]
      : null,
    '',
    actionFns.length > 0
      ? `  const cols = columns({ ${[
          ...(edit ? [`edit: (row) => navigate(\`\${${path}}/\${row.id}/edit\`)`] : []),
          ...(destroy ? ['remove: (row) => setDeleting(row)'] : []),
        ].join(', ')} });`
      : '  const cols = columns();',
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
          '      <form role="search" className="flex items-end gap-2" onSubmit={onSearch}>',
          `        <Input label={t('web.crud.search')} name="q" type="search" value={draft} onChange={(e) => setDraft(e.target.value)} />`,
          '        <Button type="submit" variant="secondary">',
          "          {t('web.crud.search')}",
          '        </Button>',
          '      </form>',
        ]
      : null,
    '      {error === null ? null : <Alert tone="danger">{error}</Alert>}',
    '      {result === null ? (',
    "        error === null ? <p className=\"text-muted text-sm\">{t('web.crud.loading')}</p> : null",
    '      ) : result.meta.total === 0 ? (',
    '        <EmptyState',
    search
      ? "          title={q === '' ? t('web.crud.empty_title') : t('web.crud.empty_search', { q })}"
      : "          title={t('web.crud.empty_title')}",
    create ? "          description={t('web.crud.empty_description')}" : null,
    create ? `          action={<Button onClick={() => navigate(\`\${${path}}/new\`)}>{t('web.crud.create')}</Button>}` : null,
    '        />',
    '      ) : (',
    '        <Card>',
    `          <Table columns={cols} rows={result.data} rowKey={(row) => row.id} caption={t('${key(m, 'title')}')} />`,
    '          <footer className="text-muted flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">',
    "            <span>{t('web.crud.total', { total: result.meta.total })}</span>",
    '            <Pagination page={result.meta.page} pageCount={Math.max(1, result.meta.lastPage)} onPageChange={(p) => go(p)} />',
    '          </footer>',
    '        </Card>',
    '      )}',
    destroy
      ? [
          '      <Modal',
          '        open={deleting !== null}',
          '        role="alertdialog"',
          "        title={t('web.crud.confirm_delete_title')}",
          "        description={t('web.crud.confirm_delete')}",
          '        onClose={() => {',
          '          if (!removing) setDeleting(null);',
          '        }}',
          '        footer={',
          '          <>',
          '            <Button variant="secondary" disabled={removing} onClick={() => setDeleting(null)}>',
          "              {t('web.crud.cancel')}",
          '            </Button>',
          '            <Button variant="danger" loading={removing} onClick={() => void confirmDelete()}>',
          "              {t('web.crud.delete')}",
          '            </Button>',
          '          </>',
          '        }',
          '      />',
        ]
      : null,
    '    </section>',
    '  );',
    '}',
  ];
  return { path: `web/src/modules/${m.module}/${listPage(m)}.tsx`, contents: render(lines), kind: 'generated', generator: 'react' };
}
