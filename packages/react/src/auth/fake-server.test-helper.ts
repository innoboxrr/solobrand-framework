/**
 * An in-memory /auth server for the screen tests: `GET /auth/session`, `GET /auth/me`,
 * `/auth/csrf`, and per-route overrides. Records every call.
 */
import { failure, fakeFetch, json, type RecordedCall } from '../api/fake-fetch.test-helper.js';
import { createApiClient, type SoloApiClient } from '../api/client.js';

export interface FakeUser {
  id: number;
  email: string;
  name: string | null;
  email_verified_at: string | null;
}

export type Route = (call: RecordedCall, server: FakeServer) => Response | Promise<Response>;

export interface FakeServer {
  user: FakeUser | null;
  readonly calls: RecordedCall[];
  readonly client: SoloApiClient;
  routes: Record<string, Route>;
  posts(path: string): RecordedCall[];
}

export const alice: FakeUser = { id: 1, email: 'alice@example.test', name: 'Alice', email_verified_at: '2026-11-01T00:00:00Z' };

export function fakeServer(initial: FakeUser | null = null, routes: Record<string, Route> = {}): FakeServer {
  const server: FakeServer = {
    user: initial,
    calls: [],
    client: undefined as unknown as SoloApiClient,
    routes,
    posts: (path) => server.calls.filter((c) => c.method === 'POST' && c.url === path),
  };
  const { fetch, calls } = fakeFetch((call) => {
    const own = server.routes[`${call.method} ${call.url}`];
    if (own) return own(call, server);
    if (call.url === '/auth/csrf') return server.user ? json({ data: { csrfToken: 'csrf-1' } }, 200, { 'X-CSRF-Token': 'csrf-1' }) : new Response(null, { status: 204 });
    if (call.url === '/auth/session') return json({ data: server.user ? { user: server.user, via: 'session', scopes: [] } : { user: null, via: null, scopes: [] } });
    if (call.url === '/auth/me') return server.user ? json({ data: { user: server.user, via: 'session', scopes: [] } }) : failure(401, 'You need to sign in.');
    return json({ data: null });
  });
  (server as { calls: RecordedCall[] }).calls = calls;
  (server as { client: SoloApiClient }).client = createApiClient('', { fetch });
  return server;
}

export { failure, json };
