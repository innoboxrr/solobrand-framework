import { AppError } from '@solobrand/core';
import type { HttpContext, Middleware } from '@solobrand/http';
import type { Ability, Gate } from '../contracts.js';
import { authTokens } from '../provider/tokens.js';

/** Where the subject comes from: a value, or a function of the request. `null`/`undefined` = it does not exist (404). */
export type SubjectResolver = object | ((ctx: HttpContext) => object | null | undefined | Promise<object | null | undefined>);

export interface CanOptions {
  /** 404 instead of 403 so existence never leaks. */
  readonly hide?: boolean;
  /** A gate to use instead of the container's `authTokens.gate`. */
  readonly gate?: Gate;
}

function gateOf(ctx: HttpContext, gate: Gate | null | undefined): Gate {
  return gate ?? ctx.container.make(authTokens.gate);
}

async function resolveSubject(ctx: HttpContext, subject: SubjectResolver | undefined): Promise<{ found: boolean; value: object | undefined }> {
  if (subject === undefined) return { found: true, value: undefined };
  const value = typeof subject === 'function' ? await subject(ctx) : subject;
  if (value === null || value === undefined) return { found: false, value: undefined };
  return { found: true, value };
}

/**
 * `can('update', (ctx) => loadPost(ctx))` — route middleware. Throws
 * AppError forbidden (401 for a guest) or not_found with `hide`.
 */
export function can(ability: Ability, subject?: SubjectResolver, options: CanOptions = {}): Middleware {
  return async (ctx, next) => {
    const resolved = await resolveSubject(ctx, subject);
    if (!resolved.found) throw new AppError('not_found');
    const authorizeOptions = options.hide === undefined ? {} : { hide: options.hide };
    await gateOf(ctx, options.gate).authorize(ctx.user, ability, resolved.value, authorizeOptions);
    return next();
  };
}

/**
 * One-line FormRequest `authorize()`:
 * `authorize(ctx: HttpContext) { return authorizeWith(null, 'update', postOf)(ctx); }`
 * Pass `null` as gate to use the container's. Returns false → the kernel's 403;
 * with `{ hide: true }` a denial throws not_found instead.
 */
export function authorizeWith(
  gate: Gate | null,
  ability: Ability,
  subject?: SubjectResolver,
  options: { readonly hide?: boolean } = {},
): (ctx: HttpContext) => Promise<boolean> {
  return async (ctx) => {
    const resolved = await resolveSubject(ctx, subject);
    if (!resolved.found) {
      if (options.hide === true) throw new AppError('not_found');
      return false;
    }
    const g = gateOf(ctx, gate);
    if (options.hide === true) {
      await g.authorize(ctx.user, ability, resolved.value, { hide: true });
      return true;
    }
    return g.allows(ctx.user, ability, resolved.value as ({ readonly __subject: string } & object) | undefined);
  };
}
