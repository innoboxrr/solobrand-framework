// @a-mano — routes written by hand. The ones app.json generates live in
// app/routes/<model>.ts and are registered by app/routes/index.ts.
/**
 * Like Laravel's `routes/api.php`, for what reads. What CHANGES data is an action: declare it in
 * app.json `actions` (with its `route`) and `sb generate` writes its route; under
 * `sb verify --strict` a hand route that writes is refused unless app.json `actions_exempt`
 * lists it with its reason (a provider's webhook):
 *
 *   router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
 *     r.get('/reports/summary', SummaryRequest).name('reports.summary');
 *   });
 */
import { respond, type Router } from '@solobrand/http';

export function apiRoutes(router: Router): void {
  router.group({ prefix: '/api', name: 'api.' }, (r) => {
    // Public: lets the platform (and you) check the Worker is up. Says nothing else.
    r.get('/health', () => respond({ status: 'ok' })).name('health');
  });
}
