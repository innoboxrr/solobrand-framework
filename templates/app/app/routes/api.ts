// @a-mano — routes written by hand. The ones app.json generates live in
// app/routes/<model>.ts and are registered by app/routes/index.ts.
/**
 * Like Laravel's `routes/api.php`. Point a route at a FormRequest class
 * (`sb make:request Name`) or a small handler:
 *
 *   router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
 *     r.post('/invoices/:id/send', SendInvoiceRequest).name('invoices.send');
 *   });
 */
import { respond, type Router } from '@solobrand/http';

export function apiRoutes(router: Router): void {
  router.group({ prefix: '/api', name: 'api.' }, (r) => {
    // Public: lets the platform (and you) check the Worker is up. Says nothing else.
    r.get('/health', () => respond({ status: 'ok' })).name('health');
  });
}
