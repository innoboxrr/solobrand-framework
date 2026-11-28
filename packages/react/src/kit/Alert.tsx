import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx.js';
import { useKitText } from './i18n.js';
import { CloseIcon, DangerIcon, InfoIcon, SuccessIcon, WarningIcon } from './icons.js';

export type AlertTone = 'info' | 'success' | 'warning' | 'danger';

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  readonly tone?: AlertTone;
  readonly title?: ReactNode;
  /** Replaces the tone icon; `null` hides it. */
  readonly icon?: ReactNode;
  /** Shows a dismiss button. */
  readonly onDismiss?: () => void;
}

const ICONS = { info: InfoIcon, success: SuccessIcon, warning: WarningIcon, danger: DangerIcon } as const;

/** Warnings and errors interrupt (role="alert"); info and success are polite (role="status"). */
export const Alert = forwardRef<HTMLDivElement, AlertProps>(function Alert({ tone = 'info', title, icon, onDismiss, className, children, ...rest }, ref) {
  const t = useKitText();
  const Icon = ICONS[tone];
  return (
    <div ref={ref} role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'} {...rest} className={cx('sb-alert', `sb-alert--${tone}`, className)}>
      {icon === undefined ? <Icon className="sb-alert__icon" /> : icon !== null && <span className="sb-alert__icon" aria-hidden="true">{icon}</span>}
      <div className="sb-alert__content">
        {title !== undefined && <p className="sb-alert__title">{title}</p>}
        {children !== undefined && <div className="sb-alert__body">{children}</div>}
      </div>
      {onDismiss && (
        <button type="button" className="sb-icon-btn sb-alert__dismiss" aria-label={t('kit.dismiss')} onClick={onDismiss}>
          <CloseIcon />
        </button>
      )}
    </div>
  );
});
