import type { PlatformClient, SaleEvents } from './index.js';

/**
 * @deprecated `PlatformClient` has `events.sale` now: write `platform.events.sale.paid(…)`.
 * Kept as an alias so code written against the first release keeps compiling.
 */
export function saleEvents(client: PlatformClient): SaleEvents {
  return client.events.sale;
}
