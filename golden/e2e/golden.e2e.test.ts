/**
 * The golden scenario, through real HTTP only (no test hooks): an app is born,
 * someone signs up, logs in, creates their own records, and somebody else
 * cannot see them. Copied into the generated app's tests/ by golden/run.mjs.
 */
import type { TestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

async function json<T>(res: { status: number; json<U>(): Promise<U>; text(): Promise<string> }, status: number): Promise<T> {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status}: ${await res.text()}`);
  return res.json<T>();
}

async function createBooking(t: TestApp): Promise<{ service: number; booking: number }> {
  const service = await json<{ data: { id: number } }>(
    await t.request('/api/services', { method: 'POST', json: { name: 'Corte', duration_minutes: 30, price: 2500, active: true } }),
    201,
  );
  const booking = await json<{ data: { id: number } }>(
    await t.request('/api/bookings', {
      method: 'POST',
      json: { service_id: service.data.id, customer_name: 'Luz', customer_email: 'luz@example.com', starts_at: '2026-12-01T10:00:00.000Z', status: 'pending', notes: null },
    }),
    201,
  );
  return { service: service.data.id, booking: booking.data.id };
}

describe('golden: bookings', () => {
  it('signs up, logs in, creates a booking and sees only their own', async () => {
    const ana = await makeApp();
    await registerAndLogin(ana, 'ana@example.com');
    const mine = await createBooking(ana);

    const shown = await json<{ data: { id: number; customer_name: string } }>(await ana.request(`/api/bookings/${mine.booking}`), 200);
    expect(shown.data.customer_name).toBe('Luz');
    const listed = await json<{ data: { id: number }[] }>(await ana.request('/api/bookings'), 200);
    expect(listed.data.map((r) => r.id)).toEqual([mine.booking]);

    // Someone else, in another browser, with their own account.
    const beto = ana.anotherClient();
    await registerAndLogin(beto, 'beto@example.com');
    expect((await beto.request(`/api/bookings/${mine.booking}`)).status).toBe(404);
    expect((await beto.request(`/api/bookings/${mine.booking}`, { method: 'PATCH', json: { status: 'cancelled' } })).status).toBe(404);
    expect((await beto.request(`/api/bookings/${mine.booking}`, { method: 'DELETE' })).status).toBe(404);
    const theirs = await json<{ data: { id: number }[] }>(await beto.request('/api/bookings'), 200);
    expect(theirs.data).toEqual([]);

    // Beto cannot book on Ana's service either.
    const foreign = await beto.request('/api/bookings', {
      method: 'POST',
      json: { service_id: mine.service, customer_name: 'X', customer_email: 'x@example.com', starts_at: '2026-12-01T10:00:00.000Z', status: 'pending' },
    });
    expect(foreign.status).toBe(422);

    // Ana's booking is untouched.
    const still = await json<{ data: { status: string } }>(await ana.request(`/api/bookings/${mine.booking}`), 200);
    expect(still.data.status).toBe('pending');
  });

  it('a guest cannot read or write bookings', async () => {
    const t = await makeApp();
    expect((await t.request('/api/bookings')).status).toBe(401);
    await t.request('/auth/csrf');
    expect((await t.request('/api/bookings', { method: 'POST', json: {} })).status).toBe(401);
  });

  it('services are public to read but only their owner changes them', async () => {
    const ana = await makeApp();
    await registerAndLogin(ana, 'ana@example.com');
    const { service } = await createBooking(ana);

    const guest = ana.anotherClient();
    expect((await guest.request(`/api/services/${service}`)).status).toBe(200);

    const beto = ana.anotherClient();
    await registerAndLogin(beto, 'beto@example.com');
    expect((await beto.request(`/api/services/${service}`, { method: 'PATCH', json: { name: 'Mío' } })).status).toBe(404);
    expect((await beto.request(`/api/services/${service}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('unique and exists run against the real database: a taken code and a missing foreign key are 422, never 500 (AUD-33)', async () => {
    const ana = await makeApp();
    await registerAndLogin(ana, 'ana@example.com');
    const location = await json<{ data: { id: number } }>(await ana.request('/api/locations', { method: 'POST', json: { name: 'Centro' } }), 201);

    const room = await ana.request('/api/rooms', { method: 'POST', json: { location_id: location.data.id, code: 'A-1', capacity: 12 } });
    await json<{ data: { id: number } }>(room, 201);

    // unique: the same code again, even from someone else, is a field error.
    const beto = ana.anotherClient();
    await registerAndLogin(beto, 'beto@example.com');
    const taken = await beto.request('/api/rooms', { method: 'POST', json: { location_id: location.data.id, code: 'A-1', capacity: 4 } });
    expect(taken.status).toBe(422);
    expect(Object.keys((await taken.json<{ errors: Record<string, string[]> }>()).errors)).toEqual(['code']);

    // exists: a location that is not there is a field error.
    const missing = await ana.request('/api/rooms', { method: 'POST', json: { location_id: location.data.id + 1000, code: 'B-2', capacity: 4 } });
    expect(missing.status).toBe(422);
    expect(Object.keys((await missing.json<{ errors: Record<string, string[]> }>()).errors)).toEqual(['location_id']);

    // And a fresh code on a real location still goes through.
    await json<{ data: { id: number } }>(await beto.request('/api/rooms', { method: 'POST', json: { location_id: location.data.id, code: 'B-2', capacity: 4 } }), 201);
  });
});
