/** Making an automation, or changing one's own: when, only if, do what, with which values. */
import { useId, useState, type FormEvent } from 'react';
import { isApiError } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import { Alert } from '../kit/Alert.js';
import { Button } from '../kit/Button.js';
import { Card } from '../kit/Card.js';
import { Input, Select } from '../kit/Input.js';
import type { AutomationCondition, AutomationDraft, AutomationsData, AutomationValue } from './useAutomations.js';

const OPS: readonly AutomationCondition['op'][] = ['eq', 'neq', 'contains', 'gt', 'lt'];
const MAX_CONDITIONS = 5;
const WHOLE = new Set(['integer', 'int', 'bigint', 'id', 'money']);

/** What was written, as the field takes it; a `{{place}}` stays as it is, for the event to fill. */
export function valueOf(text: string, type: string): AutomationValue {
  const t = text.trim();
  if (WHOLE.has(type) && /^-?\d{1,15}$/.test(t)) return Number(t);
  if ((type === 'boolean' || type === 'bool') && (t === 'true' || t === 'false')) return t === 'true';
  return text;
}

const textOf = (v: AutomationValue | undefined): string => (v === null || v === undefined ? '' : String(v));

/** `9` UTC as it is on the person's clock today. */
function localHour(hour: number, locale: string): string {
  const d = new Date();
  d.setUTCHours(hour, 0, 0, 0);
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export interface AutomationFormProps {
  readonly options: Pick<AutomationsData, 'events' | 'actions'>;
  /** The one being changed. */
  readonly initial?: AutomationDraft;
  onSave(draft: AutomationDraft): Promise<void>;
  onCancel(): void;
}

export function AutomationForm({ options, initial, onSave, onCancel }: AutomationFormProps): JSX.Element {
  const { t, locale } = useI18n();
  const [name, setName] = useState(initial?.name ?? '');
  // One choice on screen: an event by its name, or a schedule.
  const [on, setOn] = useState(initial === undefined ? '' : initial.trigger.type === 'event' ? `event:${initial.trigger.event}` : initial.trigger.every);
  const [hour, setHour] = useState(initial?.trigger.type === 'schedule' ? (initial.trigger.hour ?? 9) : 9);
  const [when, setWhen] = useState<readonly { field: string; op: AutomationCondition['op']; value: string }[]>(initial?.when.map((c) => ({ ...c, value: textOf(c.value) })) ?? []);
  const [actionId, setActionId] = useState(initial?.action ?? '');
  const [input, setInput] = useState<Readonly<Record<string, string>>>(Object.fromEntries(Object.entries(initial?.input ?? {}).map(([k, v]) => [k, textOf(v)])));
  const [errors, setErrors] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const places = useId();

  const event = on.startsWith('event:') ? on.slice(6) : null;
  const action = options.actions.find((a) => a.id === actionId);
  const offered = [...(event !== null ? (options.events.find((e) => e.event === event)?.places ?? []) : []), 'event.at'];
  const errorOf = (field: string): string | undefined => errors[field]?.join(' ');

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrors({});
    setFailed(null);
    const values: Record<string, AutomationValue> = {};
    for (const f of action?.fields ?? []) if ((input[f.name] ?? '') !== '') values[f.name] = valueOf(input[f.name] ?? '', f.type);
    try {
      await onSave({
        name,
        trigger: event !== null ? { type: 'event', event } : on === 'daily' ? { type: 'schedule', every: 'daily', hour } : { type: 'schedule', every: 'hourly' },
        when: event !== null ? when : [],
        action: actionId,
        input: values,
      });
    } catch (error) {
      setErrors(isApiError(error) ? (error.errors ?? {}) : {});
      setFailed(isApiError(error) && error.message !== '' ? error.message : t('errors.internal'));
      setBusy(false);
    }
  };

  const change = (i: number, to: Partial<(typeof when)[number]>): void => setWhen(when.map((c, j) => (j === i ? { ...c, ...to } : c)));

  return (
    <Card title={initial === undefined ? t('automations.new') : t('automations.edit')} headingLevel={2}>
      <form className="sb-automations__form" onSubmit={(e) => void submit(e)}>
        {failed !== null && <Alert tone="danger">{failed}</Alert>}
        <Input label={t('automations.name')} value={name} required maxLength={120} error={errorOf('name')} onChange={(e) => setName(e.target.value)} />

        <Select
          label={t('automations.when')}
          value={on}
          required
          placeholder={t('automations.choose')}
          error={errorOf('trigger')}
          options={[...options.events.map((e) => ({ value: `event:${e.event}`, label: t('automations.on_event', { event: e.event }) })), { value: 'hourly', label: t('automations.hourly') }, { value: 'daily', label: t('automations.daily') }]}
          onChange={(e) => setOn(e.target.value)}
        />
        {on === 'daily' && (
          <Select
            label={t('automations.hour')}
            hint={t('automations.hour_local', { time: localHour(hour, locale) })}
            value={String(hour)}
            options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00 UTC` }))}
            onChange={(e) => setHour(Number(e.target.value))}
          />
        )}

        {event !== null && (
          <fieldset className="sb-automations__set">
            <legend>{t('automations.only_if')}</legend>
            {offered.length === 1 && <p className="sb-automations__hint">{t('automations.not_seen')}</p>}
            <datalist id={places}>
              {offered.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
            {when.map((c, i) => (
              <div key={i} className="sb-automations__condition">
                <Input label={t('automations.place')} hideLabel placeholder="data.status" list={places} value={c.field} required onChange={(e) => change(i, { field: e.target.value })} />
                <Select label={t('automations.compare')} hideLabel value={c.op} options={OPS.map((op) => ({ value: op, label: t(`automations.op.${op}`) }))} onChange={(e) => change(i, { op: e.target.value as AutomationCondition['op'] })} />
                <Input label={t('automations.value')} hideLabel placeholder={t('automations.value')} value={c.value} onChange={(e) => change(i, { value: e.target.value })} />
                <Button variant="ghost" size="sm" onClick={() => setWhen(when.filter((_, j) => j !== i))}>
                  {t('automations.remove_condition')}
                </Button>
              </div>
            ))}
            {errorOf('when') !== undefined && <Alert tone="danger">{errorOf('when')}</Alert>}
            {when.length < MAX_CONDITIONS && (
              <div>
                <Button variant="secondary" size="sm" onClick={() => setWhen([...when, { field: '', op: 'eq', value: '' }])}>
                  {t('automations.add_condition')}
                </Button>
              </div>
            )}
          </fieldset>
        )}

        <Select
          label={t('automations.do')}
          value={actionId}
          required
          placeholder={t('automations.choose')}
          hint={action?.description ?? undefined}
          error={errorOf('action')}
          options={options.actions.map((a) => ({ value: a.id, label: a.label }))}
          onChange={(e) => setActionId(e.target.value)}
        />
        {action !== undefined && (
          <>
            <Alert tone={!action.asks && event !== null ? 'warning' : 'info'}>
              {t(action.asks ? 'automations.asks' : 'automations.alone')}
              {!action.asks && event !== null && ` ${t('automations.alone_event')}`}
              {action.credits && ` ${t('automations.credits')}`}
            </Alert>
            {action.fields.length > 0 && (
              <fieldset className="sb-automations__set">
                <legend>{t('automations.with')}</legend>
                <p className="sb-automations__hint">
                  {t('automations.places')} {offered.map((p) => `{{${p}}}`).join('  ')}
                </p>
                {action.fields.map((f) => (
                  <Input
                    key={`${action.id}/${f.name}`}
                    label={f.name}
                    hint={f.values !== undefined ? f.values.join(' · ') : f.type === 'boolean' || f.type === 'bool' ? 'true · false' : undefined}
                    required={f.required}
                    value={input[f.name] ?? ''}
                    error={errorOf(`input.${f.name}`)}
                    onChange={(e) => setInput({ ...input, [f.name]: e.target.value })}
                  />
                ))}
              </fieldset>
            )}
          </>
        )}
        <div className="sb-automations__buttons">
          <Button type="submit" loading={busy}>
            {t('automations.save')}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            {t('automations.cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
