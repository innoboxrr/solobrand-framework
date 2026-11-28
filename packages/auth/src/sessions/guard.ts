import type { HttpContext, Principal } from '@solobrand/http';
import type { Guard } from '../contracts.js';
import type { DatabaseSessionManager } from './manager.js';

/** The `session` guard: the principal behind the session cookie, or null. Never throws for a bad cookie. */
export class SessionGuard implements Guard {
  readonly name = 'session' as const;
  constructor(private readonly sessions: DatabaseSessionManager) {}

  async authenticate(ctx: HttpContext): Promise<Principal | null> {
    try {
      return await this.sessions.user(ctx);
    } catch {
      return null;
    }
  }
}
