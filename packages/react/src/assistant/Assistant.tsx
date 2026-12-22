/**
 * `<Assistant />`: a button on the corner of the app and, behind it, the conversation. It shows nothing
 * until the app's owner turns the assistant on for whoever is looking, so it can be on every page from
 * the start. What it says is shown as plain text, never as HTML or links: it may repeat what others wrote.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { createApiClient } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import type { ApiClient } from '../index.js';
import { Button } from '../kit/Button.js';
import { cx } from '../kit/cx.js';
import { ChatIcon, CloseIcon, SuccessIcon, WarningIcon } from '../kit/icons.js';
import { Spinner } from '../kit/Spinner.js';
import { useAssistant, type AssistantAsk } from './useAssistant.js';

export interface AssistantProps {
  /** Your client (`useAuth().client`); default one of its own, same origin. */
  readonly client?: ApiClient;
  /** `buyer`: on the store's public pages, with the buyer's session. */
  readonly audience?: 'user' | 'buyer';
  readonly endpoint?: string;
  /** The panel's title (default «Assistant»). */
  readonly title?: ReactNode;
  /** What it says before anyone writes. */
  readonly greeting?: ReactNode;
  readonly className?: string;
}

/** What an action would do, as pairs: its data, not its shape. */
export function previewRows(preview: unknown): readonly (readonly [string, string])[] {
  const isObject = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);
  // The runner's own preview when the action has none: `{ action, input }`.
  const data = isObject(preview) && typeof preview['action'] === 'string' && isObject(preview['input']) ? preview['input'] : preview;
  const show = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));
  if (!isObject(data)) return data === undefined || data === null ? [] : [['', show(data)]];
  return Object.entries(data).flatMap(([k, v]): (readonly [string, string])[] => (v === null || v === undefined ? [] : isObject(v) ? Object.entries(v).flatMap(([kk, vv]) => (vv === null || vv === undefined ? [] : [[`${k}.${kk}`, show(vv)] as const])) : [[k, show(v)]]));
}

const MAX_TEXT = 4000;

export function Assistant({ client: given, audience = 'user', endpoint, title, greeting, className }: AssistantProps): JSX.Element | null {
  const { t, locale } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const [own] = useState(() => given ?? createApiClient('', { locale: () => localeRef.current }));
  const chat = useAssistant({ client: given ?? own, audience, ...(endpoint !== undefined ? { endpoint } : {}) });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const id = useId();
  const launcher = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { lines, asks, busy, error } = chat;

  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, asks, busy, error, open]);

  if (chat.enabled !== true) return null;

  const close = (): void => {
    setOpen(false);
    launcher.current?.focus();
  };
  const waiting = busy || asks.length > 0;
  const submit = (event?: FormEvent): void => {
    event?.preventDefault();
    if (waiting || text.trim() === '') return;
    chat.send(text);
    setText('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };
  const name = title ?? t('assistant.title');

  return (
    <div className={cx('sb-assistant', className)}>
      {open && (
        <section
          id={`${id}-panel`}
          role="dialog"
          aria-labelledby={`${id}-title`}
          className="sb-assistant__panel"
          onKeyDown={(event) => {
            if (event.key === 'Escape') close();
          }}
        >
          <header className="sb-assistant__header">
            <h2 id={`${id}-title`} className="sb-assistant__title">
              {name}
            </h2>
            {lines.length > 0 && (
              <Button variant="ghost" size="sm" onClick={chat.clear}>
                {t('assistant.clear')}
              </Button>
            )}
            <button type="button" className="sb-icon-btn" aria-label={t('assistant.close')} onClick={close}>
              <CloseIcon />
            </button>
          </header>
          <div ref={log} className="sb-assistant__log" role="log" aria-live="polite" aria-busy={busy} tabIndex={0} aria-label={t('assistant.conversation')}>
            <p className="sb-assistant__hint">{greeting ?? t('assistant.greeting')}</p>
            {lines.map((line, i) =>
              line.kind === 'ran' ? (
                <p key={i} className={cx('sb-assistant__ran', !line.ok && 'sb-assistant__ran--failed')}>
                  {line.ok ? <SuccessIcon /> : <WarningIcon />} {t(line.ok ? 'assistant.ran' : 'assistant.ran_failed', { action: line.text })}
                </p>
              ) : (
                <p key={i} className={cx('sb-assistant__line', `sb-assistant__line--${line.kind}`)}>
                  <span className="sb-sr-only">{line.kind === 'person' ? t('assistant.you') : name}: </span>
                  {line.text}
                </p>
              ),
            )}
            {asks.map((ask) => (
              <Ask key={ask.id} ask={ask} onDecide={(yes) => chat.decide(ask.id, yes)} />
            ))}
            {busy && (
              <p className="sb-assistant__hint">
                <Spinner decorative size="sm" /> {chat.doing.length > 0 ? t('assistant.doing', { action: chat.doing.join(', ') }) : t('assistant.thinking')}
              </p>
            )}
            {error !== null && (
              <div role="alert" className="sb-assistant__error">
                <p>{error !== '' ? error : t('errors.internal')}</p>
                <Button variant="secondary" size="sm" onClick={chat.retry}>
                  {t('assistant.retry')}
                </Button>
              </div>
            )}
          </div>
          <form className="sb-assistant__form" onSubmit={submit}>
            <textarea
              ref={field}
              className="sb-control"
              rows={2}
              maxLength={MAX_TEXT}
              value={text}
              aria-label={t('assistant.write')}
              placeholder={asks.length > 0 ? t('assistant.decide_first') : t('assistant.write')}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
            />
            <Button type="submit" disabled={waiting || text.trim() === ''}>
              {t('assistant.send')}
            </Button>
          </form>
        </section>
      )}
      <button ref={launcher} type="button" className="sb-assistant__launcher" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => (open ? close() : setOpen(true))}>
        <ChatIcon /> <span>{name}</span>
      </button>
    </div>
  );
}

function Ask({ ask, onDecide }: { readonly ask: AssistantAsk; readonly onDecide: (approve: boolean) => void }): JSX.Element {
  const { t } = useI18n();
  const rows = previewRows(ask.preview);
  return (
    <div role="group" aria-label={ask.label} className="sb-assistant__ask">
      <p className="sb-assistant__ask-title">{ask.label}</p>
      {rows.length > 0 && (
        <dl>
          {rows.map(([k, v], i) => (
            <div key={i}>
              {k !== '' && <dt>{k}</dt>}
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {ask.confirms && (
        <p className="sb-assistant__warn">
          <WarningIcon /> {t('assistant.cannot_undo')}
        </p>
      )}
      <div className="sb-assistant__ask-buttons">
        <Button size="sm" variant={ask.confirms ? 'danger' : 'primary'} onClick={() => onDecide(true)}>
          {t('assistant.approve')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => onDecide(false)}>
          {t('assistant.decline')}
        </Button>
      </div>
    </div>
  );
}
