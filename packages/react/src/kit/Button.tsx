import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx.js';
import { Spinner } from './Spinner.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** Shows a spinner, sets aria-busy and blocks clicks (the button stays focusable). */
  readonly loading?: boolean;
  readonly fullWidth?: boolean;
  readonly leadingIcon?: ReactNode;
  readonly trailingIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, fullWidth = false, leadingIcon, trailingIcon, type = 'button', disabled, className, children, onClick, ...rest },
  ref,
) {
  const inert = disabled === true || loading;
  return (
    <button
      ref={ref}
      type={type}
      {...rest}
      // While loading the button keeps focus (aria-disabled) instead of dropping it (disabled).
      disabled={disabled}
      aria-disabled={inert || undefined}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      className={cx('sb-btn', `sb-btn--${variant}`, `sb-btn--${size}`, fullWidth && 'sb-btn--block', className)}
      onClick={(event) => {
        if (inert) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {loading ? <Spinner decorative size="sm" /> : leadingIcon}
      {children !== undefined && <span className="sb-btn__label">{children}</span>}
      {!loading && trailingIcon}
    </button>
  );
});
