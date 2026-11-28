import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx.js';

export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  /** Decorative icon or illustration (hidden from assistive tech). */
  readonly icon?: ReactNode;
  /** Usually a primary Button ("Create the first…"). */
  readonly action?: ReactNode;
  readonly headingLevel?: 2 | 3 | 4 | 5 | 6;
}

export const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(function EmptyState(
  { title, description, icon, action, headingLevel = 3, className, children, ...rest },
  ref,
) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div ref={ref} {...rest} className={cx('sb-empty', className)}>
      {icon !== undefined && <div className="sb-empty__icon" aria-hidden="true">{icon}</div>}
      <Heading className="sb-empty__title">{title}</Heading>
      {description !== undefined && <p className="sb-empty__description">{description}</p>}
      {children}
      {action !== undefined && <div className="sb-empty__action">{action}</div>}
    </div>
  );
});
