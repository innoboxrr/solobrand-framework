import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cx } from './cx.js';
import { Field, useFieldContext, useFieldControl } from './Field.js';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Shorthand: wraps the control in a <Field> with this label (ignored inside a Field). */
  readonly label?: ReactNode;
  readonly hint?: ReactNode;
  /** Error text for the shorthand Field (empty / undefined = valid). */
  readonly error?: ReactNode;
  /** Shorthand only: the label is visually hidden but still names the control for screen readers. */
  readonly hideLabel?: boolean;
  /** Marks the control invalid without a Field (a Field with `error` does it for you). */
  readonly invalid?: boolean;
  readonly size?: 'sm' | 'md' | 'lg';
}

const InputControl = forwardRef<HTMLInputElement, Omit<InputProps, 'label' | 'hint' | 'error' | 'hideLabel'>>(function InputControl({ invalid, size = 'md', className, id, required, disabled, type = 'text', ...rest }, ref) {
  const { invalid: isInvalid, ...wired } = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'], 'aria-invalid': rest['aria-invalid'] });
  return <input ref={ref} type={type} {...rest} {...wired} className={cx('sb-control', 'sb-input', `sb-control--${size}`, isInvalid && 'sb-control--invalid', className)} />;
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Shorthand: wraps the control in a <Field> with this label (ignored inside a Field). */
  readonly label?: ReactNode;
  readonly hint?: ReactNode;
  /** Error text for the shorthand Field (empty / undefined = valid). */
  readonly error?: ReactNode;
  /** Shorthand only: the label is visually hidden but still names the control for screen readers. */
  readonly hideLabel?: boolean;
  readonly invalid?: boolean;
}

const TextareaControl = forwardRef<HTMLTextAreaElement, Omit<TextareaProps, 'label' | 'hint' | 'error' | 'hideLabel'>>(function TextareaControl({ invalid, className, id, required, disabled, rows = 4, ...rest }, ref) {
  const { invalid: isInvalid, ...wired } = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'], 'aria-invalid': rest['aria-invalid'] });
  return <textarea ref={ref} rows={rows} {...rest} {...wired} className={cx('sb-control', 'sb-textarea', isInvalid && 'sb-control--invalid', className)} />;
});

export interface SelectOption {
  readonly value: string;
  readonly label: ReactNode;
  readonly disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  /** Shorthand: wraps the control in a <Field> with this label (ignored inside a Field). */
  readonly label?: ReactNode;
  readonly hint?: ReactNode;
  /** Error text for the shorthand Field (empty / undefined = valid). */
  readonly error?: ReactNode;
  /** Shorthand only: the label is visually hidden but still names the control for screen readers. */
  readonly hideLabel?: boolean;
  readonly invalid?: boolean;
  readonly size?: 'sm' | 'md' | 'lg';
  /** Options as data; `children` <option>s also work. */
  readonly options?: readonly SelectOption[];
  /** First, empty option (value ""), disabled once something is chosen when `required`. */
  readonly placeholder?: string;
}

const SelectControl = forwardRef<HTMLSelectElement, Omit<SelectProps, 'label' | 'hint' | 'error' | 'hideLabel'>>(function SelectControl(
  { invalid, size = 'md', options, placeholder, className, id, required, disabled, children, ...rest },
  ref,
) {
  const { invalid: isInvalid, ...wired } = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'], 'aria-invalid': rest['aria-invalid'] });
  // A select is named by its label (Field or `label`), never by the option it shows: with no
  // label, aria-label or aria-labelledby at all, the placeholder names it instead of nothing
  // (P24-131). Better: `label` with `hideLabel` when the design has no room for a visible one.
  const inField = useFieldContext() !== null;
  const unnamed = !inField && rest['aria-label'] === undefined && rest['aria-labelledby'] === undefined;
  return (
    <span className={cx('sb-select', `sb-control--${size}`)}>
      <select ref={ref} {...(unnamed && placeholder !== undefined && placeholder !== '' ? { 'aria-label': placeholder } : {})} {...rest} {...wired} className={cx('sb-control', 'sb-select__control', `sb-control--${size}`, isInvalid && 'sb-control--invalid', className)}>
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

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, hint, error, hideLabel, ...rest }, ref) {
  const inField = useFieldContext() !== null;
  if (label === undefined || inField) return <InputControl ref={ref} {...rest} />;
  return (
    <Field label={label} hint={hint} error={error} hideLabel={hideLabel === true} required={rest.required === true} disabled={rest.disabled === true}{...(rest.id !== undefined ? { htmlFor: rest.id } : {})}>
      <InputControl ref={ref} {...rest} />
    </Field>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ label, hint, error, hideLabel, ...rest }, ref) {
  const inField = useFieldContext() !== null;
  if (label === undefined || inField) return <TextareaControl ref={ref} {...rest} />;
  return (
    <Field label={label} hint={hint} error={error} hideLabel={hideLabel === true} required={rest.required === true} disabled={rest.disabled === true}{...(rest.id !== undefined ? { htmlFor: rest.id } : {})}>
      <TextareaControl ref={ref} {...rest} />
    </Field>
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ label, hint, error, hideLabel, ...rest }, ref) {
  const inField = useFieldContext() !== null;
  if (label === undefined || inField) return <SelectControl ref={ref} {...rest} />;
  return (
    <Field label={label} hint={hint} error={error} hideLabel={hideLabel === true} required={rest.required === true} disabled={rest.disabled === true}{...(rest.id !== undefined ? { htmlFor: rest.id } : {})}>
      <SelectControl ref={ref} {...rest} />
    </Field>
  );
});
