import { forwardRef, useEffect, useId, useImperativeHandle, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx.js';
import { joinIds } from './Field.js';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** The clickable label next to the box. */
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly error?: ReactNode;
  /** Shows the "mixed" state (select-all with some rows selected). */
  readonly indeterminate?: boolean;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, hint, error, indeterminate = false, id, className, 'aria-describedby': describedBy, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? `sb-checkbox-${auto}`;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const showHint = hint !== undefined && hint !== null && hint !== '';
  const invalid = error !== undefined && error !== null && error !== '' && error !== false;
  const inner = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inner.current as HTMLInputElement);
  useEffect(() => {
    if (inner.current) inner.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <div className={cx('sb-check', className)} data-invalid={invalid || undefined}>
      <input
        ref={inner}
        type="checkbox"
        id={inputId}
        {...rest}
        className="sb-check__box"
        aria-invalid={invalid || undefined}
        aria-describedby={joinIds(showHint && hintId, invalid && errorId, describedBy)}
      />
      <label htmlFor={inputId} className="sb-check__label">
        {label}
      </label>
      {showHint && (
        <p id={hintId} className="sb-field__hint sb-check__hint">
          {hint}
        </p>
      )}
      <div className="sb-field__live" aria-live="polite" aria-atomic="true">
        {invalid && (
          <p id={errorId} className="sb-field__error sb-check__hint">
            {error}
          </p>
        )}
      </div>
    </div>
  );
});
