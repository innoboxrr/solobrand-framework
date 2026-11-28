import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { isApiError } from '../api/client.js';
import type { Translate } from '../i18n/index.js';

export type FieldErrors = Readonly<Record<string, string>>;

export interface FormFailure {
  /** One message for the whole form, if any. */
  readonly form: string | null;
  /** The first message per field (already translated by the server). */
  readonly fields: FieldErrors;
}

/**
 * What a failed submit shows. Field errors come translated from the server
 * (it reads our Accept-Language); everything else is the client's own text
 * for the error code, or the server's message for the codes whose message
 * is the point (wrong credentials, throttling with its wait).
 */
export function describeFailure(error: unknown, t: Translate, visibleFields: readonly string[]): FormFailure {
  if (!isApiError(error)) return { form: t('errors.internal'), fields: {} };
  const fields: Record<string, string> = {};
  const hidden: string[] = [];
  for (const [field, list] of Object.entries(error.errors ?? {})) {
    const first = list[0];
    if (first === undefined) continue;
    if (visibleFields.includes(field)) Object.defineProperty(fields, field, { value: first, enumerable: true });
    else hidden.push(first);
  }
  let form: string | null = null;
  if (hidden.length > 0) form = hidden[0] ?? null;
  else if (Object.keys(fields).length === 0) {
    const serverWords = error.code === 'rate_limited' || error.code === 'unauthenticated' || error.code === 'validation_failed';
    form = serverWords && !error.message.startsWith('errors.') ? error.message : t(`errors.${error.code}`);
  }
  return { form, fields };
}

/** `busy` + a submit wrapper that ignores double submits and unmounted updates. */
export function useSubmit(): { busy: boolean; run: (work: () => Promise<void>) => Promise<void> } {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback(async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);
  return { busy, run };
}

export const isEmailLike = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/**
 * Focus for a screen that swaps its form for a result: the returned ref goes on the result
 * (an Alert with `tabIndex={-1}`), and it takes focus when `shown` turns true. Without it the
 * focused button disappears and focus falls to <body>: keyboard and screen-reader users lose
 * their place and may never hear the result (WCAG 2.4.3, 4.1.3).
 */
export function useFocusWhen<T extends HTMLElement>(shown: boolean): RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (shown) ref.current?.focus();
  }, [shown]);
  return ref;
}

/**
 * After a failed submit (`fields` / `form` set again each time), focus the first invalid
 * control in the form; with no field error, the form-level alert. The control's
 * aria-describedby then reads its error.
 */
export function useFocusFailure(formRef: RefObject<HTMLFormElement>, fields: FieldErrors, form: string | null): void {
  useEffect(() => {
    const root = formRef.current;
    if (root === null) return;
    const target = Object.keys(fields).length > 0 ? root.querySelector<HTMLElement>('[aria-invalid="true"]') : form !== null ? root.querySelector<HTMLElement>('[role="alert"]') : null;
    target?.focus();
  }, [formRef, fields, form]);
}
