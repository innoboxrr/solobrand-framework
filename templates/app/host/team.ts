/**
 * Host part `team` 1.1: who may manage this app, and who holds each permission plugins declare
 * (`catalog.manage`…, P24-129). Without a session: 401. Managers (the `team.manage` ability,
 * AuthServiceProvider: the e-mails in APP_MANAGERS) hold every permission; anyone else holds a
 * permission when the gate allows it under that same name (define it in AuthServiceProvider, e.g.
 * from a role → permission table). Change who holds what there, never here.
 */
import { authTokens } from '@solobrand/auth';
import { AppError } from '@solobrand/core';
import type { HttpContext, Principal } from '@solobrand/http';
import { hostCheck, type HostTeam11 } from '@solobrand/plugins';

export async function requireManager(ctx: HttpContext): Promise<Principal> {
  if (ctx.user === null) throw new AppError('unauthenticated');
  const gate = ctx.container.make(authTokens.gate);
  if (!(await gate.allows(ctx.user, 'team.manage'))) throw new AppError('forbidden');
  return ctx.user;
}

export async function can(ctx: HttpContext, permission: string): Promise<boolean> {
  if (ctx.user === null) return false;
  const gate = ctx.container.make(authTokens.gate);
  return (await gate.allows(ctx.user, 'team.manage')) || (await gate.allows(ctx.user, permission));
}

export async function requirePermission(ctx: HttpContext, permission: string): Promise<Principal> {
  if (ctx.user === null) throw new AppError('unauthenticated');
  if (!(await can(ctx, permission))) throw new AppError('forbidden');
  return ctx.user;
}

hostCheck<HostTeam11>({ requireManager, requirePermission, can });
