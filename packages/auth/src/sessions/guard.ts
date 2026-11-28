import type { HttpContext, Principal } from '@solobrand/http';
import type { Guard } from '../contracts.js';
import type { DatabaseSessionManager } from './manager.js';

/**
 * The `actingAs()` test hook (`readTestPrincipal`, @solobrand/http). It must
 * return null unless the env enables it (SOLOBRAND_TESTING=1 plus its key).
 */
export type TestPrincipalReader = (request: Request, env: Readonly<Record<string, unknown>>) => Principal | null;

export interface SessionGuardOptions {
  /** Read first; null falls through to the real cookie check. */
  readonly readTestPrincipal?: TestPrincipalReader;
}

/** The `session` guard: the principal behind the session cookie, or null. Never throws for a bad cookie. */
export class SessionGuard implements Guard {
  readonly name = 'session' as const;
  private readonly readTestPrincipal: TestPrincipalReader | undefined;

  constructor(
    private readonly sessions: DatabaseSessionManager,
    options: SessionGuardOptions = {},
  ) {
    this.readTestPrincipal = options.readTestPrincipal;
  }

  async authenticate(ctx: HttpContext): Promise<Principal | null> {
    try {
      if (this.readTestPrincipal) {
        const env = (ctx.app as { env?: Readonly<Record<string, unknown>> } | undefined)?.env ?? {};
        const acting = this.readTestPrincipal(ctx.request, env);
        if (acting && acting.via === 'session') return acting;
      }
      return await this.sessions.user(ctx);
    } catch {
      return null;
    }
  }
}
