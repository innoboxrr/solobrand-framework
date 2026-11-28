import { forwardRef, type HTMLAttributes } from 'react';
import { cx } from './cx.js';

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  readonly tone?: Tone;
  /** Shows a small dot before the text. */
  readonly dot?: boolean;
}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(function Badge({ tone = 'neutral', dot = false, className, children, ...rest }, ref) {
  return (
    <span ref={ref} {...rest} className={cx('sb-badge', `sb-badge--${tone}`, className)}>
      {dot && <span className="sb-badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
});
