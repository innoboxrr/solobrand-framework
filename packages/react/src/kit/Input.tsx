import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cx } from './cx.js';
import { useFieldControl } from './Field.js';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Marks the control invalid without a Field (a Field with `error` does it for you). */
  readonly invalid?: boolean;
  readonly size?: 'sm' | 'md' | 'lg';
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ invalid, size = 'md', className, id, required, disabled, type = 'text', ...rest }, ref) {
  const { invalid: isInvalid, ...wired } = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'], 'aria-invalid': rest['aria-invalid'] });
  return <input ref={ref} type={type} {...rest} {...wired} className={cx('sb-control', 'sb-input', `sb-control--${size}`, isInvalid && 'sb-control--invalid', className)} />;
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ invalid, className, id, required, disabled, rows = 4, ...rest }, ref) {
  const { invalid: isInvalid, ...wired } = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'], 'aria-invalid': rest['aria-invalid'] });
  return <textarea ref={ref} rows={rows} {...rest} {...wired} className={cx('sb-control', 'sb-textarea', isInvalid && 'sb-control--invalid', className)} />;
});

export interface SelectOption {
  readonly value: string;
  readonly label: ReactNode;
  readonly disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  readonly invalid?: boolean;
  readonly size?: 'sm' | 'md' | 'lg';
  /** Options as data; `children` <option>s also work. */
  readonly options?: readonly SelectOption[];
  /** First, empty option (value ""), disabled once something is chosen when `required`. */
  readonly placeholder?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { invalid, size = 'md', options, placeholder, className, id, required, disabled, children, ...rest },
  ref,
) {
  const { invalid: isInvalid, ...wired } = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'], 'aria-invalid': rest['aria-invalid'] });
  return (
    <span className={cx('sb-select', `sb-control--${size}`)}>
      <select ref={ref} {...rest} {...wired} className={cx('sb-control', 'sb-select__control', `sb-control--${size}`, isInvalid && 'sb-control--invalid', className)}>
        {placeholder !== undefined && (
          <option value="" disabled={wired.required === true}>
            {placeholder}
          </option>
        )}
        {options?.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
        {children}
      </select>
    </span>
  );
});
