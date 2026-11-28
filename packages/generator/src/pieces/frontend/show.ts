/** `Show<Name>Page.tsx`: one record, its fields, edit and delete. */
import type { GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, render, type Lines } from '../backend/code.js';
import { apiName, pathName } from './api.js';
import { display, label, needs } from './display.js';
import { key, type UiModel } from './ui.js';

export const showPage = (m: UiModel): string => `Show${m.name}Page`;

export function showFile(m: UiModel): GeneratedFile {
  const api = apiName(m);
  const path = pathName(m);
  const edit = m.has('update');
  const destroy = m.has('destroy');
  const n = needs(m, m.visible);
  const kit = ['Button', 'Card', 'EmptyState', ...(n.badge ? ['Badge'] : []), ...(destroy ? ['Modal'] : [])];

  const rows: Lines = m.visible.map((f) => `    { key: '${f.name}', label: ${label(m, f)}, value: ${display(m, f, 'record').expr} },`);

  const lines: Lines = [
    GENERATED_HEADER,
    importLine('@solobrand/react', kit),
    importLine('react', ['useEffect', 'useState'], ['ReactNode']),
    importLine('react-router-dom', ['useNavigate', 'useParams']),
    n.locale ? "import { currentLocale } from '../../i18n.js';" : null,
    n.helpers.length > 0 ? importLine('../format.js', n.helpers) : null,
    "import { t, useFailure } from '../support.js';",
    `import { ${api}, ${path}, type ${m.name} } from './api.js';`,
    '',
    'interface Row {',
    '  readonly key: string;',
    '  readonly label: string;',
    '  readonly value: ReactNode;',
    '}',
    '',
    `function rows(record: ${m.name}): readonly Row[] {`,
    '  return [',
    ...rows,
    '    // @hueco show.fields',
    '    // @fin-hueco',
    '  ];',
    '}',
    '',
    `export function ${showPage(m)}() {`,
    "  const { id = '' } = useParams();",
    '  const navigate = useNavigate();',
    `  const [record, setRecord] = useState<${m.name} | null>(null);`,
    '  const [error, setError] = useState<string | null>(null);',
    destroy ? '  const [confirming, setConfirming] = useState(false);' : null,
    destroy ? '  const [removing, setRemoving] = useState(false);' : null,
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
    destroy
      ? [
          '',
          '  const confirmDelete = async (): Promise<void> => {',
          '    if (record === null || removing) return;',
          '    setRemoving(true);',
          '    try {',
          `      await ${api}.destroy(record.id);`,
          `      navigate(${path});`,
          '    } catch (e: unknown) {',
          '      setConfirming(false);',
          '      setRemoving(false);',
          '      const message = fail(e);',
          '      if (message !== null) setError(message);',
          '    }',
          '  };',
        ]
      : null,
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
    '    <section className="max-w-3xl space-y-4">',
    '      <header className="flex flex-wrap items-center justify-between gap-2">',
    `        <h1 className="text-2xl font-semibold">{t('web.crud.record', { model: t('${key(m, 'singular')}'), id: record.id })}</h1>`,
    '        <div className="flex flex-wrap gap-2">',
    '          {/* @hueco show.actions */}',
    '          {/* @fin-hueco */}',
    `          <Button variant="secondary" onClick={() => navigate(${path})}>`,
    "            {t('web.crud.back')}",
    '          </Button>',
    edit
      ? [
          `          <Button onClick={() => navigate(\`\${${path}}/\${record.id}/edit\`)}>`,
          "            {t('web.crud.edit')}",
          '          </Button>',
        ]
      : null,
    destroy
      ? [
          '          <Button variant="danger" onClick={() => setConfirming(true)}>',
          "            {t('web.crud.delete')}",
          '          </Button>',
        ]
      : null,
    '        </div>',
    '      </header>',
    '      <Card>',
    '        <dl className="divide-line divide-y">',
    '          {rows(record).map((r) => (',
    '            <div key={r.key} className="grid gap-1 px-4 py-3 sm:grid-cols-3">',
    '              <dt className="text-muted text-sm">{r.label}</dt>',
    '              <dd className="sm:col-span-2">{r.value}</dd>',
    '            </div>',
    '          ))}',
    '        </dl>',
    '      </Card>',
    destroy
      ? [
          '      <Modal',
          '        open={confirming}',
          '        role="alertdialog"',
          "        title={t('web.crud.confirm_delete_title')}",
          "        description={t('web.crud.confirm_delete')}",
          '        onClose={() => {',
          '          if (!removing) setConfirming(false);',
          '        }}',
          '        footer={',
          '          <>',
          '            <Button variant="secondary" disabled={removing} onClick={() => setConfirming(false)}>',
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
  return { path: `web/src/modules/${m.module}/${showPage(m)}.tsx`, contents: render(lines), kind: 'generated', generator: 'react' };
}
