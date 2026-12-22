/**
 * `<Automations />`: the page where who manages the app says «when this happens, do that», answers what
 * waits for them and sees what ran. What a run would do is shown as plain text: it carries what others wrote.
 */
import { useRef, useState, type ReactNode } from 'react';
import { createApiClient, isApiError } from '../api/client.js';
import { previewRows } from '../assistant/Assistant.js';
import { useI18n } from '../i18n/index.js';
import type { ApiClient } from '../index.js';
import { Alert } from '../kit/Alert.js';
import { Badge } from '../kit/Badge.js';
import { Button } from '../kit/Button.js';
import { Card } from '../kit/Card.js';
import { cx } from '../kit/cx.js';
import { EmptyState } from '../kit/EmptyState.js';
import { Modal } from '../kit/Modal.js';
import { Spinner } from '../kit/Spinner.js';
import { AutomationForm } from './AutomationForm.js';
import { useAutomations, type AutomationItem, type AutomationReview, type AutomationRunItem, type AutomationsState } from './useAutomations.js';

export interface AutomationsProps {
  /** Your client (`useAuth().client`); default one of its own, same origin. */
  readonly client?: ApiClient;
  readonly endpoint?: string;
  readonly title?: ReactNode;
  readonly className?: string;
}

/** Why it ended as it did, when the app itself decided it. */
const CODES = new Set(['person', 'interrupted', 'hourly_limit']);

export function Automations({ client: given, endpoint, title, className }: AutomationsProps): JSX.Element {
  const { t, locale } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const [own] = useState(() => given ?? createApiClient('', { locale: () => localeRef.current }));
  const state = useAutomations(given ?? own, endpoint);
  const [editing, setEditing] = useState<AutomationItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AutomationItem | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { data, error } = state;

  const attempt = async (work: () => Promise<unknown>): Promise<void> => {
    setProblem(null);
    try {
      await work();
    } catch (e) {
      setProblem(isApiError(e) && e.message !== '' ? e.message : t('errors.internal'));
    }
  };
  const time = (iso: string): string => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const when = (a: AutomationItem): string =>
    a.trigger.type === 'event' ? t('automations.on_event', { event: a.trigger.event }) : a.trigger.every === 'hourly' ? t('automations.hourly') : t('automations.daily_at', { hour: `${String(a.trigger.hour ?? 0).padStart(2, '0')}:00` });

  if (data === null) {
    return error === null ? (
      <Spinner />
    ) : (
      <Alert tone="danger">
        {error !== '' ? error : t('errors.internal')}{' '}
        <Button variant="secondary" size="sm" onClick={() => void state.reload()}>
          {t('automations.retry')}
        </Button>
      </Alert>
    );
  }

  const waiting = data.runs.filter((r) => r.status === 'waiting' && r.mine);
  const history = data.runs.filter((r) => !waiting.includes(r));

  if (editing !== null) {
    return (
      <div className={cx('sb-automations', className)}>
        <AutomationForm
          options={data}
          {...(editing !== 'new' ? { initial: editing } : {})}
          onCancel={() => setEditing(null)}
          onSave={async (draft) => {
            await state.save(draft, editing === 'new' ? undefined : editing.id);
            setEditing(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className={cx('sb-automations', className)}>
      <header className="sb-automations__header">
        <h1>{title ?? t('automations.title')}</h1>
        {data.actions.length > 0 && <Button onClick={() => setEditing('new')}>{t('automations.new')}</Button>}
      </header>
      {problem !== null && (
        <Alert tone="danger" onDismiss={() => setProblem(null)}>
          {problem}
        </Alert>
      )}

      {waiting.length > 0 && (
        <Card title={t('automations.waiting')} headingLevel={2}>
          <ul className="sb-automations__list">
            {waiting.map((r) => (
              <Waiting key={r.id} run={r} time={time(r.created_at)} state={state} />
            ))}
          </ul>
        </Card>
      )}

      {data.automations.length === 0 ? (
        <EmptyState headingLevel={2} title={t('automations.none')} description={t(data.actions.length > 0 ? 'automations.none_hint' : 'automations.no_actions')} />
      ) : (
        <Card title={t('automations.all')} headingLevel={2}>
          <ul className="sb-automations__list">
            {data.automations.map((a) => (
              <li key={a.id} className="sb-automations__item">
                <div className="sb-automations__what">
                  <p className="sb-automations__name">
                    {a.name} <Badge tone={a.enabled ? 'success' : a.stopped !== null ? 'danger' : 'neutral'}>{t(a.enabled ? 'automations.on' : 'automations.off')}</Badge>
                  </p>
                  <p className="sb-automations__hint">
                    {when(a)} → {a.action_label}
                    {a.by !== null && ` · ${t('automations.by', { email: a.by })}`}
                  </p>
                  {a.stopped !== null && <p className="sb-automations__hint sb-automations__hint--bad">{t('automations.stopped')}</p>}
                </div>
                <div className="sb-automations__buttons">
                  {(a.enabled || a.mine) && (
                    <Button variant="secondary" size="sm" aria-label={`${t(a.enabled ? 'automations.turn_off' : 'automations.turn_on')}: ${a.name}`} onClick={() => void attempt(() => state.turn(a.id, !a.enabled))}>
                      {t(a.enabled ? 'automations.turn_off' : 'automations.turn_on')}
                    </Button>
                  )}
                  {a.mine && (
                    <Button variant="secondary" size="sm" aria-label={`${t('automations.change')}: ${a.name}`} onClick={() => setEditing(a)}>
                      {t('automations.change')}
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" aria-label={`${t('automations.delete')}: ${a.name}`} onClick={() => setDeleting(a)}>
                    {t('automations.delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {history.length > 0 && (
        <Card title={t('automations.history')} headingLevel={2}>
          <ul className="sb-automations__list">
            {history.map((r) => (
              <li key={r.id} className="sb-automations__item">
                <div className="sb-automations__what">
                  <p>{r.name}</p>
                  <p className="sb-automations__hint">{time(r.created_at)}</p>
                  {r.status === 'failed' && (r.message !== null || (r.code !== null && CODES.has(r.code))) && (
                    <p className="sb-automations__hint sb-automations__hint--bad">{r.code !== null && CODES.has(r.code) ? t(`automations.code.${r.code}`) : r.message}</p>
                  )}
                </div>
                <Badge tone={r.status === 'done' ? 'success' : r.status === 'failed' ? 'danger' : 'neutral'}>{t(`automations.status.${r.status}`)}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        role="alertdialog"
        title={t('automations.delete_title', { name: deleting?.name ?? '' })}
        description={t('automations.delete_hint')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t('automations.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const id = deleting?.id;
                setDeleting(null);
                if (id !== undefined) void attempt(() => state.remove(id));
              }}
            >
              {t('automations.delete')}
            </Button>
          </>
        }
      />
    </div>
  );
}

/** A run that waits for this person: what it would do, asked for now, and their answer. */
function Waiting({ run, time, state }: { readonly run: AutomationRunItem; readonly time: string; readonly state: AutomationsState }): JSX.Element {
  const { t } = useI18n();
  const [shown, setShown] = useState<AutomationReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const act = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (e) {
      setProblem(isApiError(e) && e.message !== '' ? e.message : t('errors.internal'));
    } finally {
      setBusy(false);
    }
  };
  const look = (): Promise<void> => act(async () => setShown(await state.review(run.id)));
  const yes = (): Promise<void> =>
    act(async () => {
      const answer = await state.approve(run.id, shown?.confirmation_id);
      // It did not run and still waits: what was on screen is old.
      if (answer.status === 'waiting') {
        setShown(null);
        setProblem(answer.error?.message ?? null);
      }
    });
  const rows = shown?.preview === undefined ? [] : previewRows(shown.preview);

  return (
    <li className="sb-automations__item">
      <div className="sb-automations__what">
        <p className="sb-automations__name">{run.name}</p>
        <p className="sb-automations__hint">{time}</p>
        {rows.length > 0 && (
          <dl className="sb-automations__preview">
            {rows.map(([k, v], i) => (
              <div key={i}>
                {k !== '' && <dt>{k}</dt>}
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {shown?.confirms === true && shown.error === undefined && <p className="sb-automations__hint sb-automations__hint--bad">{t('assistant.cannot_undo')}</p>}
        {(problem ?? shown?.error?.message) !== undefined && (problem ?? shown?.error?.message) !== null && (
          <p role="alert" className="sb-automations__hint sb-automations__hint--bad">
            {problem ?? shown?.error?.message}
          </p>
        )}
      </div>
      <div className="sb-automations__buttons">
        {shown === null || shown.error !== undefined ? (
          <Button size="sm" loading={busy} aria-label={`${t('automations.review')}: ${run.name}`} onClick={() => void look()}>
            {t('automations.review')}
          </Button>
        ) : (
          <Button size="sm" variant={shown.confirms ? 'danger' : 'primary'} loading={busy} aria-label={`${t('assistant.approve')}: ${run.name}`} onClick={() => void yes()}>
            {t('assistant.approve')}
          </Button>
        )}
        <Button size="sm" variant="secondary" disabled={busy} aria-label={`${t('assistant.decline')}: ${run.name}`} onClick={() => void act(() => state.decline(run.id))}>
          {t('assistant.decline')}
        </Button>
      </div>
    </li>
  );
}
