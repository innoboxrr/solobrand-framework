/**
 * Host part `team` 1.0.0: who may manage this app (activate and configure plugins, their
 * settings pages). Without a session: 401. Without the `team.manage` ability (AuthServiceProvider:
 * the e-mails in APP_MANAGERS): 403. Change who counts as a manager there, never here.
 */
import { authTokens } from '@solobrand/auth';
import { AppError } from '@solobrand/core';
import type { HttpContext, Principal } from '@solobrand/http';
import { hostCheck, type HostTeam } from '@solobrand/plugins';

export async function requireManager(ctx: HttpContext): Promise<Principal> {
  if (ctx.user === null) throw new AppError('unauthenticated');
  const gate = ctx.container.make(authTokens.gate);
  if (!(await gate.allows(ctx.user, 'team.manage'))) throw new AppError('forbidden');
  return ctx.user;
}

hostCheck<HostTeam>({ requireManager });
