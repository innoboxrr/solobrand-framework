/**
 * Laravel-like assertions. They throw an Error with the response body (or the
 * table's rows) in the message, so a failing test says why.
 *
 *   assertStatus(res, 201);
 *   await assertJsonPath(res, 'data.title', 'Hola');
 *   await assertValidationError(res, 'email');
 *   await assertDatabaseHas(db, 'posts', { title: 'Hola' });
 */
import type { Database } from '@solobrand/db';
import type { TestResponse } from './index.js';
import { BufferedResponse } from './client.js';
import { identifier, whereClause } from './sql.js';

export class TestAssertionError extends Error {
  override readonly name = 'TestAssertionError';
}

async function bodyPreview(response: TestResponse): Promise<string> {
  try {
    const text = await response.text();
    return text.length > 500 ? `${text.slice(0, 500)}…` : text;
  } catch {
    return '(body already read)';
  }
}

/** Synchronous (the status is known): `assertStatus(res, 200)` needs no await, though awaiting it is harmless. */
export function assertStatus(response: TestResponse, expected: number): void {
  if (response.status !== expected) {
    const body = response instanceof BufferedResponse ? response.bodyText : '(not a test client response)';
    throw new TestAssertionError(`Expected status ${expected}, got ${response.status}. Body: ${body.length > 500 ? `${body.slice(0, 500)}…` : body}`);
  }
}

/** Reads `a.b.0.c` from a value; `undefined` when a step is missing. */
export function jsonPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const step of path === '' ? [] : path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(step)) return undefined;
      current = current[Number(step)];
    } else {
      if (!Object.prototype.hasOwnProperty.call(current, step)) return undefined;
      current = (current as Record<string, unknown>)[step];
    }
  }
  return current;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * `expected` may be a value (deep equality) or a predicate. Returns the value
 * found, so a test can keep using it.
 */
export async function assertJsonPath(response: TestResponse, path: string, expected: unknown): Promise<unknown> {
  const actual = jsonPath(await response.json(), path);
  const ok = typeof expected === 'function' ? (expected as (v: unknown) => unknown)(actual) === true : deepEqual(actual, expected);
  if (!ok) {
    const shown = typeof expected === 'function' ? 'a value matching the predicate' : JSON.stringify(expected);
    throw new TestAssertionError(`Expected JSON path "${path}" to be ${shown}, got ${JSON.stringify(actual)}. Body: ${await bodyPreview(response)}`);
  }
  return actual;
}

/**
 * 422 with `errors[field]` present (envelope `{ errors: { field: [keys] } }`).
 * With `messageKey`, that key must be among the field's messages.
 */
export async function assertValidationError(response: TestResponse, field: string, messageKey?: string): Promise<void> {
  if (response.status !== 422) {
    throw new TestAssertionError(`Expected a 422 validation error on "${field}", got ${response.status}. Body: ${await bodyPreview(response)}`);
  }
  const errors = jsonPath(await response.json(), 'errors');
  const messages = typeof errors === 'object' && errors !== null ? (errors as Record<string, unknown>)[field] : undefined;
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new TestAssertionError(`Expected a validation error on "${field}". Body: ${await bodyPreview(response)}`);
  }
  if (messageKey !== undefined && !messages.includes(messageKey)) {
    throw new TestAssertionError(`Expected "${field}" to fail with "${messageKey}", got ${JSON.stringify(messages)}`);
  }
}

/** The response has no error for `field` (it may still be another 422). */
export async function assertNoValidationError(response: TestResponse, field: string): Promise<void> {
  if (response.status !== 422) return;
  const messages = jsonPath(await response.json(), `errors.${field}`);
  if (Array.isArray(messages) && messages.length > 0) {
    throw new TestAssertionError(`Expected no validation error on "${field}", got ${JSON.stringify(messages)}`);
  }
}

async function countMatching(db: Database, table: string, conditions: Readonly<Record<string, unknown>>): Promise<number> {
  const where = whereClause(conditions);
  const row = await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${identifier(table)} WHERE ${where.sql}`, where.params);
  return Number(row?.n ?? 0);
}

async function tablePreview(db: Database, table: string): Promise<string> {
  const rows = await db.select(`SELECT * FROM ${identifier(table)} LIMIT 10`);
  return JSON.stringify(rows);
}

export async function assertDatabaseHas(db: Database, table: string, conditions: Readonly<Record<string, unknown>>): Promise<void> {
  if ((await countMatching(db, table, conditions)) === 0) {
    throw new TestAssertionError(`Expected a row in "${table}" matching ${JSON.stringify(conditions)}. First rows: ${await tablePreview(db, table)}`);
  }
}

export async function assertDatabaseMissing(db: Database, table: string, conditions: Readonly<Record<string, unknown>>): Promise<void> {
  const n = await countMatching(db, table, conditions);
  if (n > 0) throw new TestAssertionError(`Expected no row in "${table}" matching ${JSON.stringify(conditions)}, found ${n}.`);
}

export async function assertDatabaseCount(db: Database, table: string, expected: number, conditions: Readonly<Record<string, unknown>> = {}): Promise<void> {
  const n = await countMatching(db, table, conditions);
  if (n !== expected) throw new TestAssertionError(`Expected ${expected} rows in "${table}" matching ${JSON.stringify(conditions)}, found ${n}.`);
}
