/**
 * The FormRequest pipeline: authorize (closed unless it returns exactly
 * `true`) → parse the body once → validate with the container's validator →
 * handle. Data is wrapped with `respond`; a Response passes through.
 */
import { AppError, token, type Token } from '@solobrand/core';
import { createValidator, type Input, type Validator } from '@solobrand/validation';
import { FormRequest, type Action, type FormRequestClass, type Handler, type HttpContext } from '../contracts.js';
import { entriesToInput, setOwn } from '../context/body.js';
import { isAppError } from './errors.js';

/**
 * Where the kernel finds the validator (bind one with a DB `lookup` for
 * `unique` / `exists`). Unbound, the stock `createValidator()` is used. The
 * validation package exposes no token yet (see CONTRACT-CHANGES.md).
 */
export const validatorToken: Token<Validator> = token<Validator>('validation.validator');

let stock: Validator | null = null;
function defaultValidator(): Validator {
  stock ??= createValidator();
  return stock;
}

export function isFormRequestClass(action: Action): action is FormRequestClass {
  return typeof action === 'function' && action.prototype instanceof FormRequest;
}

/** Query first, body over it (Laravel's `all()`); own properties only. */
export function requestInput(ctx: HttpContext, body: Input): Record<string, unknown> {
  const out = entriesToInput(ctx.query);
  for (const [k, v] of Object.entries(body)) setOwn(out, k, v);
  return out;
}

function respondData(data: unknown, status: number): Response {
  if (status === 204 || status === 205 || status === 304) return new Response(null, { status });
  return Response.json({ data: data === undefined ? null : data }, { status });
}

export async function runFormRequest(Cls: FormRequestClass, ctx: HttpContext): Promise<Response> {
  const request = new Cls();
  if ((await request.authorize(ctx)) !== true) throw new AppError('forbidden');
  const rules = await request.rules(ctx);
  let data: Readonly<Record<string, unknown>> = {};
  if (Object.keys(rules).length > 0) {
    const input = requestInput(ctx, await ctx.body());
    const validator = ctx.container.has(validatorToken) ? ctx.container.make(validatorToken) : defaultValidator();
    const result = await validator.validate(input, rules);
    if (!result.ok) {
      const e = result.error;
      if (!isAppError(e)) throw new AppError('internal', 'errors.validator_bad_result');
      const extra: { params?: Record<string, string | number>; errors?: Record<string, readonly string[]> } = {};
      if (e.params) extra.params = { ...e.params };
      if (e.errors) extra.errors = { ...e.errors };
      throw new AppError(e.code, e.messageKey, extra);
    }
    data = result.value.data;
  }
  const out = await request.handle(ctx, Object.freeze({ ...data }));
  if (out instanceof Response) return out;
  return respondData(out, request.status);
}

export async function runAction(action: Action, ctx: HttpContext): Promise<Response> {
  if (isFormRequestClass(action)) return runFormRequest(action, ctx);
  const out: unknown = await (action as Handler)(ctx);
  if (out instanceof Response) return out;
  return respondData(out, 200);
}
