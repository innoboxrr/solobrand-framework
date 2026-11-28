import type { PlatformClient } from './index.js';
import type { SaleEvents, SaleInput, SoloBrandPlatformClient } from './client.js';

/**
 * `events.sale` for any `PlatformClient` (e.g. one resolved from `platformToken`, typed with the
 * frozen interface). Uses the client's own helpers when it has them.
 */
export function saleEvents(client: PlatformClient): SaleEvents {
  const own = (client.events as Partial<SoloBrandPlatformClient['events']>).sale;
  if (own) return own;
  const make = (type: string) => async (sale: SaleInput) => {
    const { contact, id, occurredAt, ...data } = sale;
    await client.events.emit({
      type,
      data: { ...data, currency: typeof sale.currency === 'string' ? sale.currency.toUpperCase() : sale.currency },
      ...(contact ? { contact } : {}),
      ...(id !== undefined ? { id } : {}),
      ...(occurredAt !== undefined ? { occurredAt } : {}),
    });
  };
  return { paid: make('crm.sale.paid'), refunded: make('crm.sale.refunded'), failed: make('crm.sale.failed') };
}
