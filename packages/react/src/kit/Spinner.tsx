import type { HTMLAttributes } from 'react';
import { cx } from './cx.js';
import { useKitText } from './i18n.js';

export type SpinnerSize = 'sm' | 'md' | 'lg';

export interface SpinnerProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  readonly size?: SpinnerSize;
  /** Accessible text; defaults to the `kit.loading` key. */
  readonly label?: string;
  /** Purely visual (inside a button that already says it is busy): no role, hidden from AT. */
  readonly decorative?: boolean;
}

export function Spinner({ size = 'md', label, decorative = false, className, ...rest }: SpinnerProps): JSX.Element {
  const t = useKitText();
  if (decorative) {
    return <span {...rest} className={cx('sb-spinner', `sb-spinner--${size}`, className)} aria-hidden="true" />;
  }
  return (
    <span role="status" {...rest} className={cx('sb-spinner-wrap', className)}>
      <span className={cx('sb-spinner', `sb-spinner--${size}`)} aria-hidden="true" />
      <span className="sb-sr-only">{label ?? t('kit.loading')}</span>
    </span>
  );
}
