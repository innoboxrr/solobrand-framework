import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cx } from './cx.js';
import { useKitText } from './i18n.js';
import { CloseIcon } from './icons.js';

export type ToastTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export interface ToastOptions {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly tone?: ToastTone;
  /** Milliseconds before it goes away; 0 keeps it until dismissed. Default 5000. */
  readonly duration?: number;
  /** Optional action (e.g. an "Undo" Button). */
  readonly action?: ReactNode;
}

export interface ToastApi {
  /** Shows a toast and returns its id. */
  show(options: ToastOptions): string;
  dismiss(id: string): void;
  clear(): void;
}

interface ToastEntry extends ToastOptions {
  readonly id: string;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast() must be used inside <ToastProvider>.');
  return api;
}

export interface ToastProviderProps {
  readonly children?: ReactNode;
  /** Where the stack sits. Default 'bottom-end'. */
  readonly placement?: 'top-end' | 'bottom-end' | 'top-center' | 'bottom-center';
  /** Oldest toasts beyond this are dropped. Default 5. */
  readonly max?: number;
}

let seq = 0;

/** Holds the toast stack: a polite live region; danger toasts use role="alert". */
export function ToastProvider({ children, placement = 'bottom-end', max = 5 }: ToastProviderProps): JSX.Element {
  const t = useKitText();
  const [toasts, setToasts] = useState<readonly ToastEntry[]>([]);

  const dismiss = useCallback((id: string) => setToasts((list) => list.filter((x) => x.id !== id)), []);
  const show = useCallback(
    (options: ToastOptions) => {
      seq += 1;
      const id = `sb-toast-${seq}`;
      setToasts((list) => [...list, { ...options, id }].slice(-Math.max(1, max)));
      return id;
    },
    [max],
  );
  const clear = useCallback(() => setToasts([]), []);
  const api = useMemo<ToastApi>(() => ({ show, dismiss, clear }), [show, dismiss, clear]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <section className={cx('sb-toasts', `sb-toasts--${placement}`)} aria-label={t('kit.toast.region')} aria-live="polite" aria-relevant="additions">
        <ol className="sb-toasts__list">
          {toasts.map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} dismissLabel={t('kit.dismiss')} />
          ))}
        </ol>
      </section>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss, dismissLabel }: { toast: ToastEntry; onDismiss: (id: string) => void; dismissLabel: string }): JSX.Element {
  const { id, title, description, tone = 'neutral', duration = 5000, action } = toast;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = useCallback(() => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  const start = useCallback(() => {
    stop();
    if (duration > 0) timer.current = setTimeout(() => onDismiss(id), duration);
  }, [duration, id, onDismiss, stop]);
  useEffect(() => {
    start();
    return stop;
  }, [start, stop]);
  return (
    <li
      className={cx('sb-toast', `sb-toast--${tone}`)}
      role={tone === 'danger' ? 'alert' : 'status'}
      // Hovering or focusing pauses the timer so the toast can be read and acted on.
      onMouseEnter={stop}
      onMouseLeave={start}
      onFocus={stop}
      onBlur={start}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDismiss(id);
      }}
    >
      <div className="sb-toast__content">
        <p className="sb-toast__title">{title}</p>
        {description !== undefined && <p className="sb-toast__description">{description}</p>}
      </div>
      {action !== undefined && <div className="sb-toast__action">{action}</div>}
      <button type="button" className="sb-icon-btn sb-toast__dismiss" aria-label={dismissLabel} onClick={() => onDismiss(id)}>
        <CloseIcon />
      </button>
    </li>
  );
}
