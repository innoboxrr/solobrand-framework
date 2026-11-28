/**
 * Like Laravel's `AppServiceProvider`: this file is yours. Bind your own
 * services in `register()` and use what others bound in `boot()`.
 *
 *   register(app) {
 *     app.singleton(invoiceNumbers, (c) => new InvoiceNumbers(c.make(dbTokens.database)));
 *   }
 *   boot(app) {
 *     app.events.on('auth.registered', async ({ userId }) => { ... });
 *   }
 */
import type { Application, ServiceProvider } from '@solobrand/core';

export class AppServiceProvider implements ServiceProvider {
  readonly name = 'app';

  register(_app: Application): void {
    // Bind your services here.
  }

  boot(_app: Application): void {
    // Listen to events, configure what other providers bound.
  }
}
