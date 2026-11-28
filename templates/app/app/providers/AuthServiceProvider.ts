/**
 * Like Laravel's `AuthServiceProvider`: registers the policies app.json
 * generates. Everything not granted by a policy is denied.
 */
import { authTokens } from '@solobrand/auth';
import type { Application, ServiceProvider } from '@solobrand/core';
import { registerPolicies } from '../policies/index.js';

export class AuthServiceProvider implements ServiceProvider {
  readonly name = 'app.auth';

  register(): void {
    // Nothing to bind: @solobrand/auth binds the gate.
  }

  boot(app: Application): void {
    registerPolicies(app.make(authTokens.gate));
  }
}
