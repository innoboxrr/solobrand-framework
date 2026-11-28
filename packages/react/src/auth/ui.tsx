/**
 * PLACEHOLDERS until the kit (`../kit/index.js`, another sub-front) lands:
 * just enough markup for the auth screens. Replace the imports in the
 * screens with the kit's Button / Input / Card and delete this file.
 */
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';

export function Card({ title, children }: { readonly title?: ReactNode; readonly children?: ReactNode }): JSX.Element {
  return (
    <section className="sb-card">
      {title !== undefined && <h1 className="sb-card__title">{title}</h1>}
      {children}
    </section>
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly loading?: boolean;
}

export function Button({ loading = false, disabled, children, type = 'button', ...rest }: ButtonProps): JSX.Element {
  return (
    <button {...rest} type={type} className="sb-button" disabled={disabled === true || loading} aria-busy={loading || undefined}>
      {children}
    </button>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly label: ReactNode;
  readonly error?: string | undefined;
}

export function Input({ label, error, id, ...rest }: InputProps): JSX.Element {
  const auto = useId();
  const inputId = id ?? auto;
  const errorId = `${inputId}-error`;
  return (
    <div className="sb-field">
      <label htmlFor={inputId}>{label}</label>
      <input {...rest} id={inputId} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} />
      {error && (
        <p id={errorId} className="sb-field__error">
          {error}
        </p>
      )}
    </div>
  );
}

export function Alert({ tone, children }: { readonly tone: 'error' | 'success' | 'info'; readonly children?: ReactNode }): JSX.Element {
  return (
    <div className={`sb-alert sb-alert--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}
