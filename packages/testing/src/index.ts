/**
 * @solobrand/testing — public contracts (FROZEN by F0) + stubs. Implemented by F2 (P24-57).
 * Tests run on the real Workers runtime (@cloudflare/vitest-pool-workers), each with a fresh D1.
 */
import { notImplemented, type Application } from '@solobrand/core';
import type { Database, Migration, Row } from '@solobrand/db';
import type { Kernel, Principal } from '@solobrand/http';

export interface TestApp {
  readonly app: Application;
  readonly db: Database;
  /** Sends a request through the kernel, keeping cookies between calls like a browser. */
  request(path: string, init?: RequestInit & { json?: unknown }): Promise<TestResponse>;
  /** Next requests authenticate as this user (session guard; `via: 'token'` for the token guard). */
  actingAs(user: { id: number; email: string }, options?: { via?: Principal['via']; scopes?: readonly string[] }): TestApp;
  /** A second, independent client (another browser): for "someone else gets 404" tests. */
  anotherClient(): TestApp;
}

export interface TestResponse {
  readonly status: number;
  readonly headers: Headers;
  json<T = unknown>(): Promise<T>;
  text(): Promise<string>;
}

export interface Factory<T extends Row> {
  make(overrides?: Partial<T>): T;
  create(db: Database, overrides?: Partial<T>): Promise<T & { id: number }>;
  count(n: number): Factory<T>;
}

export function createTestApp(_options: { kernel: (env: Record<string, unknown>) => Kernel; migrations: readonly Migration[]; env?: Record<string, unknown> }): Promise<TestApp> {
  return notImplemented('F2 testing');
}

export function defineFactory<T extends Row>(_table: string, _definition: (seq: number) => T): Factory<T> {
  return notImplemented('F2 testing');
}
