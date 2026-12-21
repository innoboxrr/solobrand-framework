/**
 * Like Laravel's `AuthServiceProvider`: registers the policies app.json
 * generates. Everything not granted by a policy is denied.
 */
import { authTokens } from '@solobrand/auth';
import type { Application, ServiceProvider } from '@solobrand/core';
import type { HttpContext } from '@solobrand/http';
import { registerPolicies } from '../policies/index.js';

/** The e-mails in APP_MANAGERS (comma-separated), lowercased. */
export function managerEmails(env: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const raw = typeof env['APP_MANAGERS'] === 'string' ? env['APP_MANAGERS'] : '';
  return new Set(
    raw
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e !== ''),
  );
}

/** Whether the request's user manages the app (`team.manage`): plugins and their settings. */
export async function isManager(ctx: HttpContext): Promise<boolean> {
  return ctx.user !== null && (await ctx.container.make(authTokens.gate).allows(ctx.user, 'team.manage'));
}

export class AuthServiceProvider implements ServiceProvider {
  readonly name = 'app.auth';

  register(): void {
    // Nothing to bind: @solobrand/auth binds the gate.
  }

  boot(app: Application): void {
    const gate = app.make(authTokens.gate);
    registerPolicies(gate);
    // Who manages the app (the host's `team` part, host/team.ts, and the plugins' administration):
    // the e-mails in APP_MANAGERS, VERIFIED (with open registration anyone could register a
    // manager's e-mail first), signed in with a session. Nobody without it.
    const managers = managerEmails(app.env);
    gate.define('team.manage', (user) => user.via === 'session' && user.emailVerifiedAt !== null && managers.has(user.email.toLowerCase()));
  }
}
