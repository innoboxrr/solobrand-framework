import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cx, focusableIn } from './cx.js';
import { useKitText } from './i18n.js';
import { CloseIcon } from './icons.js';

export interface ModalProps {
  readonly open: boolean;
  /** Called on Esc, the close button and (unless disabled) a backdrop click. */
  readonly onClose: () => void;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children?: ReactNode;
  /** Action buttons (Cancel / Confirm). */
  readonly footer?: ReactNode;
  readonly size?: 'sm' | 'md' | 'lg';
  /** Element to focus on open; defaults to the first focusable element, else the dialog. */
  readonly initialFocus?: RefObject<HTMLElement>;
  readonly closeOnBackdrop?: boolean;
  /** Hides the × button (keep a way to close in the footer). */
  readonly hideCloseButton?: boolean;
  /** `alertdialog` for destructive confirmations. */
  readonly role?: 'dialog' | 'alertdialog';
  readonly className?: string;
}

let openCount = 0;
let savedOverflow = '';

/**
 * Modal dialog: rendered in a portal, `aria-modal`, labelled by its title, Tab / Shift+Tab stay
 * inside, Esc closes, focus goes back to whatever opened it, the page behind does not scroll.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  initialFocus,
  closeOnBackdrop = true,
  hideCloseButton = false,
  role = 'dialog',
  className,
}: ModalProps): JSX.Element | null {
  const t = useKitText();
  const id = useId();
  const titleId = `sb-modal-${id}-title`;
  const descId = `sb-modal-${id}-desc`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog) {
      const target = initialFocus?.current ?? focusableIn(dialog).find((el) => !el.classList.contains('sb-modal__close')) ?? focusableIn(dialog)[0] ?? dialog;
      target.focus();
    }
    const { body } = document;
    if (openCount === 0) savedOverflow = body.style.overflow;
    openCount += 1;
    body.style.overflow = 'hidden';
    // Focus that escapes (a click on the backdrop of another layer, programmatic focus) is pulled back.
    const onFocusIn = (event: FocusEvent): void => {
      const d = dialogRef.current;
      if (d && event.target instanceof Node && !d.contains(event.target) && isTopmost(d)) d.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      openCount -= 1;
      if (openCount === 0) body.style.overflow = savedOverflow;
      if (previous && previous.isConnected) previous.focus();
    };
    // initialFocus is read once per opening on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const items = focusableIn(dialog);
    if (items.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = items[0] as HTMLElement;
    const last = items[items.length - 1] as HTMLElement;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      className="sb-modal-backdrop"
      data-sb-modal=""
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description !== undefined ? descId : undefined}
        tabIndex={-1}
        className={cx('sb-modal', `sb-modal--${size}`, className)}
        onKeyDown={onKeyDown}
      >
        <div className="sb-modal__header">
          <h2 id={titleId} className="sb-modal__title">
            {title}
          </h2>
          {!hideCloseButton && (
            <button type="button" className="sb-icon-btn sb-modal__close" aria-label={t('kit.close')} onClick={() => onCloseRef.current()}>
              <CloseIcon />
            </button>
          )}
        </div>
        {description !== undefined && (
          <p id={descId} className="sb-modal__description">
            {description}
          </p>
        )}
        {children !== undefined && <div className="sb-modal__body">{children}</div>}
        {footer !== undefined && <div className="sb-modal__footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

function isTopmost(dialog: HTMLElement): boolean {
  const all = document.querySelectorAll('[data-sb-modal]');
  const top = all[all.length - 1];
  return top !== undefined && top.contains(dialog);
}
