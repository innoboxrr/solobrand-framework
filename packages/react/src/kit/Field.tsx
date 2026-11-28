import { createContext, useContext, useId, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx.js';

/**
 * Field wires a label, a hint and an error to the control inside it: the control gets the id
 * the <label> points at, `aria-describedby` with the hint and error ids, and `aria-invalid`
 * when there is an error. Input, Textarea and Select read it from context.
 */
export interface FieldContextValue {
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
  readonly required: boolean;
  readonly disabled: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export function useFieldContext(): FieldContextValue | null {
  return useContext(FieldContext);
}

export interface FieldProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  /** Error text (already translated). Empty / undefined means valid. */
  readonly error?: ReactNode;
  readonly required?: boolean;
  readonly disabled?: boolean;
  /** Id for the control; generated when omitted. */
  readonly htmlFor?: string;
  /** Visually hides the label (it stays for screen readers). */
  readonly hideLabel?: boolean;
  readonly children: ReactNode;
}

export function joinIds(...ids: ReadonlyArray<string | false | null | undefined>): string | undefined {
  const joined = ids.filter((id): id is string => typeof id === 'string' && id.length > 0).join(' ');
  return joined.length > 0 ? joined : undefined;
}

function hasContent(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false && node !== '';
}

export function Field({ label, hint, error, required = false, disabled = false, htmlFor, hideLabel = false, className, children, ...rest }: FieldProps): JSX.Element {
  const auto = useId();
  const id = htmlFor ?? `sb-field-${auto}`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const showHint = hasContent(hint);
  const invalid = hasContent(error);
  const value: FieldContextValue = { id, describedBy: joinIds(showHint && hintId, invalid && errorId), invalid, required, disabled };
  return (
    <div {...rest} className={cx('sb-field', className)} data-invalid={invalid || undefined} data-disabled={disabled || undefined}>
      <label htmlFor={id} className={cx('sb-field__label', hideLabel && 'sb-sr-only')}>
        {label}
        {required && (
          <span className="sb-field__required" aria-hidden="true">
            *
          </span>
        )}
      </label>
      <FieldContext.Provider value={value}>{children}</FieldContext.Provider>
      {showHint && (
        <p id={hintId} className="sb-field__hint">
          {hint}
        </p>
      )}
      {/* The live region is always there: one inserted together with its text is often not announced. */}
      <div className="sb-field__live" aria-live="polite" aria-atomic="true">
        {invalid && (
          <p id={errorId} className="sb-field__error">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export interface ControlOwnProps {
  readonly id?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly 'aria-describedby'?: string | undefined;
  readonly 'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling' | undefined;
}

/**
 * Merges a control's own props with the surrounding Field: describedby is joined, own
 * required/disabled/invalid win, but inside a Field the Field's id always wins so the
 * <label> link cannot break (set it with `<Field htmlFor>`).
 */
export function useFieldControl(props: ControlOwnProps): {
  id: string | undefined;
  required: boolean | undefined;
  disabled: boolean | undefined;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  invalid: boolean;
} {
  const field = useFieldContext();
  const invalid = props.invalid ?? (props['aria-invalid'] === true || props['aria-invalid'] === 'true' || (field?.invalid ?? false));
  return {
    id: field?.id ?? props.id,
    required: props.required ?? (field?.required ? true : undefined),
    disabled: props.disabled ?? (field?.disabled ? true : undefined),
    'aria-describedby': joinIds(field?.describedBy, props['aria-describedby']),
    'aria-invalid': invalid ? true : undefined,
    invalid,
  };
}
