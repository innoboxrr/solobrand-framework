import { forwardRef, useId, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { cx } from './cx.js';

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** When given, the card is a labelled <section> with this heading. */
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  /** Right side of the header (buttons, a menu…). */
  readonly actions?: ReactNode;
  readonly footer?: ReactNode;
  /** Heading level of the title. Default 2. */
  readonly headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** No inner padding (tables that touch the edges). */
  readonly flush?: boolean;
}

export const Card = forwardRef<HTMLElement, CardProps>(function Card(
  { title, description, actions, footer, headingLevel = 2, flush = false, className, children, ...rest },
  ref,
) {
  const id = useId();
  const titleId = `sb-card-${id}`;
  const Heading = `h${headingLevel}` as const;
  const hasHeader = title !== undefined || actions !== undefined;
  const Tag = title !== undefined ? 'section' : 'div';
  return (
    <Tag
      ref={ref as Ref<HTMLDivElement>}
      aria-labelledby={title !== undefined ? titleId : undefined}
      {...rest}
      className={cx('sb-card', className)}
    >
      {hasHeader && (
        <div className="sb-card__header">
          <div className="sb-card__heading">
            {title !== undefined && (
              <Heading id={titleId} className="sb-card__title">
                {title}
              </Heading>
            )}
            {description !== undefined && <p className="sb-card__description">{description}</p>}
          </div>
          {actions !== undefined && <div className="sb-card__actions">{actions}</div>}
        </div>
      )}
      <div className={cx('sb-card__body', flush && 'sb-card__body--flush')}>{children}</div>
      {footer !== undefined && <div className="sb-card__footer">{footer}</div>}
    </Tag>
  );
});
