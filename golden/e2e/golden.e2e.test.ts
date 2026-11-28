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

async function createReserva(t: TestApp): Promise<{ servicio: number; reserva: number }> {
  const servicio = await json<{ data: { id: number } }>(
    await t.request('/api/servicios', { method: 'POST', json: { nombre: 'Corte', duracion_minutos: 30, precio: 2500, activo: true } }),
    201,
  );
  const reserva = await json<{ data: { id: number } }>(
    await t.request('/api/reservas', {
      method: 'POST',
      json: { servicio_id: servicio.data.id, cliente_nombre: 'Luz', cliente_email: 'luz@example.com', inicia_en: '2026-12-01T10:00:00.000Z', estado: 'pendiente', notas: null },
    }),
    201,
  );
  return { servicio: servicio.data.id, reserva: reserva.data.id };
}

describe('golden: reservas', () => {
  it('signs up, logs in, creates a booking and sees only their own', async () => {
    const ana = await makeApp();
    await registerAndLogin(ana, 'ana@example.com');
    const mine = await createReserva(ana);

    const shown = await json<{ data: { id: number; cliente_nombre: string } }>(await ana.request(`/api/reservas/${mine.reserva}`), 200);
    expect(shown.data.cliente_nombre).toBe('Luz');
    const listed = await json<{ data: { id: number }[] }>(await ana.request('/api/reservas'), 200);
    expect(listed.data.map((r) => r.id)).toEqual([mine.reserva]);

    // Someone else, in another browser, with their own account.
    const beto = ana.anotherClient();
    await registerAndLogin(beto, 'beto@example.com');
    expect((await beto.request(`/api/reservas/${mine.reserva}`)).status).toBe(404);
    expect((await beto.request(`/api/reservas/${mine.reserva}`, { method: 'PATCH', json: { estado: 'cancelada' } })).status).toBe(404);
    expect((await beto.request(`/api/reservas/${mine.reserva}`, { method: 'DELETE' })).status).toBe(404);
    const theirs = await json<{ data: { id: number }[] }>(await beto.request('/api/reservas'), 200);
    expect(theirs.data).toEqual([]);

    // Beto cannot book on Ana's service either.
    const foreign = await beto.request('/api/reservas', {
      method: 'POST',
      json: { servicio_id: mine.servicio, cliente_nombre: 'X', cliente_email: 'x@example.com', inicia_en: '2026-12-01T10:00:00.000Z', estado: 'pendiente' },
    });
    expect(foreign.status).toBe(422);

    // Ana's booking is untouched.
    const still = await json<{ data: { estado: string } }>(await ana.request(`/api/reservas/${mine.reserva}`), 200);
    expect(still.data.estado).toBe('pendiente');
  });

  it('a guest cannot read or write bookings', async () => {
    const t = await makeApp();
    expect((await t.request('/api/reservas')).status).toBe(401);
    await t.request('/auth/csrf');
    expect((await t.request('/api/reservas', { method: 'POST', json: {} })).status).toBe(401);
  });

  it('services are public to read but only their owner changes them', async () => {
    const ana = await makeApp();
    await registerAndLogin(ana, 'ana@example.com');
    const { servicio } = await createReserva(ana);

    const guest = ana.anotherClient();
    expect((await guest.request(`/api/servicios/${servicio}`)).status).toBe(200);

    const beto = ana.anotherClient();
    await registerAndLogin(beto, 'beto@example.com');
    expect((await beto.request(`/api/servicios/${servicio}`, { method: 'PATCH', json: { nombre: 'Mío' } })).status).toBe(404);
    expect((await beto.request(`/api/servicios/${servicio}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('unique and exists run against the real database: a taken code and a missing foreign key are 422, never 500 (AUD-33)', async () => {
    const ana = await makeApp();
    await registerAndLogin(ana, 'ana@example.com');
    const sede = await json<{ data: { id: number } }>(await ana.request('/api/sedes', { method: 'POST', json: { nombre: 'Centro' } }), 201);

    const sala = await ana.request('/api/salas', { method: 'POST', json: { sede_id: sede.data.id, codigo: 'A-1', capacidad: 12 } });
    await json<{ data: { id: number } }>(sala, 201);

    // unique: the same code again, even from someone else, is a field error.
    const beto = ana.anotherClient();
    await registerAndLogin(beto, 'beto@example.com');
    const taken = await beto.request('/api/salas', { method: 'POST', json: { sede_id: sede.data.id, codigo: 'A-1', capacidad: 4 } });
    expect(taken.status).toBe(422);
    expect(Object.keys((await taken.json<{ errors: Record<string, string[]> }>()).errors)).toEqual(['codigo']);

    // exists: a sede that is not there is a field error.
    const missing = await ana.request('/api/salas', { method: 'POST', json: { sede_id: sede.data.id + 1000, codigo: 'B-2', capacidad: 4 } });
    expect(missing.status).toBe(422);
    expect(Object.keys((await missing.json<{ errors: Record<string, string[]> }>()).errors)).toEqual(['sede_id']);

    // And a fresh code on a real sede still goes through.
    await json<{ data: { id: number } }>(await beto.request('/api/salas', { method: 'POST', json: { sede_id: sede.data.id, codigo: 'B-2', capacidad: 4 } }), 201);
  });
});
