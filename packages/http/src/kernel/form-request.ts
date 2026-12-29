/**
 * The FormRequest pipeline: authorize (closed unless it returns exactly
 * `true`) → parse the body once → validate with the container's validator →
 * handle. Data is wrapped with `respond`; a Response passes through.
 */
import { AppError, token, type Token } from '@solobrand/core';
import { createValidator, validationTokens, type Input, type ValidationContext, type Validator } from '@solobrand/validation';
import { FormRequest, type Action, type FormRequestClass, type Handler, type HttpContext } from '../contracts.js';
import { entriesToInput, setOwn } from '../context/body.js';
import { isAppError } from './errors.js';

/**
 * Where the kernel finds the validator: the very same symbol as
 * `validationTokens.validator` (bind one with a DB `lookup` for `unique` /
 * `exists`). Unbound, the stock `createValidator()` is used.
 */
export const validatorToken: Token<Validator> = validationTokens.validator;

/** What `unique` / `exists` call to count rows (`ValidationContext.lookup`). */
export type ValidationLookup = NonNullable<ValidationContext['lookup']>;

/**
 * Where the kernel finds the query runner for `unique` / `exists` (AUD-33). When
 * bound, `runFormRequest` passes it to the validator — the stock one or the one at
 * `validatorToken` — on every validation. Bind it next to the database:
 *
 *   app.singleton(validationLookupToken, (c) => databaseLookup(c.make(dbTokens.database)));
 *
 * (`@solobrand/http` does not import `@solobrand/db`: the dependency goes app → both.)
 */
export const validationLookupToken: Token<ValidationLookup> = token<ValidationLookup>('http.validation_lookup');

type LookupParam = string | number | boolean | null;

/** The one method of `@solobrand/db`'s `Database` a lookup needs (a real Database satisfies it). */
export interface LookupDatabase {
  first(sql: string, params?: readonly LookupParam[]): Promise<Readonly<Record<string, unknown>> | null>;
}

/**
 * A lookup over a database: runs the rule's `SELECT COUNT(...)` (always with bound
 * parameters) and returns the count. Anything but a count is a 500, never a pass.
 */
export function databaseLookup(db: LookupDatabase): ValidationLookup {
  return async (sql, params) => {
    const bound = params.map((p): LookupParam => {
      if (p === null || typeof p === 'string' || typeof p === 'number' || typeof p === 'boolean') return p;
      throw new AppError('internal', 'errors.lookup_param_invalid');
    });
    const row = await db.first(sql, bound);
    const raw: unknown = row === null ? 0 : Object.values(row)[0];
    const count = typeof raw === 'bigint' ? Number(raw) : typeof raw === 'string' && /^[0-9]{1,15}$/.test(raw) ? Number(raw) : raw;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new AppError('internal', 'errors.lookup_bad_result');
    return count;
  };
}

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
    const lookup = ctx.container.has(validationLookupToken) ? ctx.container.make(validationLookupToken) : undefined;
    const result = await validator.validate(input, rules, lookup ? { lookup } : {});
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

const guards = new WeakMap<FormRequestClass, (ctx: HttpContext) => void | Promise<void>>();

/**
 * What must hold for a route to run this request, before anything of it does: it throws to refuse. Only
 * routes ask it; code that calls `runFormRequest` has its own gates (the action runner).
 */
export function guardFormRequest(Cls: FormRequestClass, guard: (ctx: HttpContext) => void | Promise<void>): void {
  guards.set(Cls, guard);
}

export async function runAction(action: Action, ctx: HttpContext): Promise<Response> {
  if (isFormRequestClass(action)) {
    await guards.get(action)?.(ctx);
    return runFormRequest(action, ctx);
  }
  const out: unknown = await (action as Handler)(ctx);
  if (out instanceof Response) return out;
  return respondData(out, 200);
}
