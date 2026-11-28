// @vitest-environment jsdom
/**
 * Behaviour of the generated pages, rendered for real: the files generated from
 * fixtures/reservas.app.json are written next to the template's own web files
 * and imported, with the real React, react-router-dom and @solobrand/react
 * (client, RequireAuth, kit). Only `fetch` is fake: a tiny in-memory server for
 * /api/reservas, /api/clientes and /auth. Each audit row (AUD-14…21) has a test
 * here that fails without its fix.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement, type ComponentType } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSpec } from '../../contracts.js';
import { generateFrontend } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../../..');
// Outside src/ (never compiled by tsc -b), inside the repo (resolves node_modules).
const dir = join(repo, 'packages', 'generator', `.render-${process.pid}`);
const spec = JSON.parse(readFileSync(join(here, '../../../fixtures/reservas.app.json'), 'utf8')) as AppSpec;

type Mod = Record<string, ComponentType & ((props: never) => unknown)>;
const mods: Record<string, Mod> = {};

beforeAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  const put = (path: string, contents: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), contents);
  };
  for (const f of generateFrontend(spec)) put(f.path, f.contents);
  for (const f of ['web/src/i18n.ts', 'web/src/modules/types.ts']) put(f, readFileSync(join(repo, 'templates/app', f), 'utf8'));
  put('lang/es.json', '{ "app.name": "Reservas" }\n');
  put('lang/en.json', '{ "app.name": "Reservas", "web.reservas.title": "Bookings" }\n'); // the app rewords a generated label
  put('tsconfig.json', JSON.stringify({ compilerOptions: { jsx: 'react-jsx', module: 'ESNext', target: 'ES2022' } }));
  for (const name of ['ListReservaPage', 'ShowReservaPage', 'ReservaForm', 'routes']) {
    mods[name] = (await import(/* @vite-ignore */ join(dir, 'web/src/modules/reservas', `${name}.tsx`))) as Mod;
  }
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

// ── the fake same-origin server ───────────────────────────────────────

interface Row {
  id: number;
  user_id: number;
  cliente_id: number;
  fecha: string;
  personas: number;
  total: number;
  estado: string;
  notas: string | null;
  created_at: string;
  updated_at: string;
}

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

let rows: Row[] = [];
let sent: Sent[] = [];
let user: { id: number; email: string; name: string | null; email_verified_at: string | null } | null = { id: 1, email: 'ana@example.com', name: 'Ana', email_verified_at: null };
/** Override one request: return a Response to answer it, undefined to fall through. */
let override: ((method: string, url: URL, body: unknown) => Promise<Response | undefined> | Response | undefined) | null = null;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const row = (id: number, extra: Partial<Row> = {}): Row => ({
  id,
  user_id: 1,
  cliente_id: 7,
  fecha: '2026-03-05T09:30:45.000Z',
  personas: 4,
  total: 1999,
  estado: 'pendiente',
  notas: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...extra,
});

async function server(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input), 'http://localhost');
  const method = (init.method ?? 'GET').toUpperCase();
  const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
  sent.push({ method, url: url.pathname + url.search, body });
  const custom = await override?.(method, url, body);
  if (custom !== undefined) return custom;
  if (url.pathname === '/auth/csrf') return json(204, null, { 'X-CSRF-Token': 'tok' });
  if (url.pathname === '/auth/me') return user === null ? json(401, { error: { code: 'unauthenticated' } }) : json(200, { data: user });
  if (url.pathname === '/api/clientes') {
    const q = url.searchParams.get('q');
    const all = [
      { id: 7, nombre: 'Ana' },
      { id: 8, nombre: 'Bruno' },
    ];
    const data = q === null ? all : all.filter((c) => c.nombre.toLowerCase().includes(q.toLowerCase()));
    return json(200, { data, meta: { page: 1, perPage: 100, total: data.length, lastPage: 1 } });
  }
  const one = /^\/api\/reservas\/(\d+)$/.exec(url.pathname);
  if (url.pathname === '/api/reservas' && method === 'GET') {
    const page = Number(url.searchParams.get('page') ?? '1');
    const perPage = 15;
    const lastPage = Math.max(1, Math.ceil(rows.length / perPage));
    return json(200, { data: rows.slice((page - 1) * perPage, page * perPage), meta: { page, perPage, total: rows.length, lastPage } });
  }
  if (url.pathname === '/api/reservas' && method === 'POST') {
    const created = row(rows.length + 1, body as Partial<Row>);
    rows.push(created);
    return json(201, { data: created });
  }
  if (one) {
    const found = rows.find((r) => r.id === Number(one[1]));
    if (!found) return json(404, { error: { code: 'not_found' } });
    if (method === 'GET') return json(200, { data: found });
    if (method === 'PATCH') {
      Object.assign(found, body);
      return json(200, { data: found });
    }
    if (method === 'DELETE') {
      rows = rows.filter((r) => r !== found);
      return json(204, null);
    }
  }
  return json(404, { error: { code: 'not_found' } });
}

beforeEach(() => {
  rows = [];
  sent = [];
  override = null;
  user = { id: 1, email: 'ana@example.com', name: 'Ana', email_verified_at: null };
  vi.stubGlobal('fetch', vi.fn(server));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ── helpers ───────────────────────────────────────────────────────────

const page = (mod: string, name: string): ComponentType => {
  const c = mods[mod]?.[name];
  if (c === undefined) throw new Error(`${mod} does not export ${name}`);
  return c as ComponentType;
};

/** Mounts the module's pages at their real paths, plus a /login marker. */
function mount(at: string): void {
  render(
    createElement(
      MemoryRouter,
      { initialEntries: [at] },
      createElement(
        Routes,
        null,
        createElement(Route, { path: '/app/reservas', element: createElement(page('ListReservaPage', 'ListReservaPage')) }),
        createElement(Route, { path: '/app/reservas/new', element: createElement(page('ReservaForm', 'CreateReservaPage')) }),
        createElement(Route, { path: '/app/reservas/:id', element: createElement(page('ShowReservaPage', 'ShowReservaPage')) }),
        createElement(Route, { path: '/app/reservas/:id/edit', element: createElement(page('ReservaForm', 'EditReservaPage')) }),
        createElement(Route, { path: '/login', element: createElement('p', null, 'LOGIN SCREEN') }),
      ),
    ),
  );
}

const requests = (method: string, prefix: string): Sent[] => sent.filter((s) => s.method === method && s.url.startsWith(prefix));

/** A promise the test resolves by hand. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((r) => {
    open = r;
  });
  return { promise, open };
}

// ── tests ─────────────────────────────────────────────────────────────

describe('list', () => {
  it('shows the rows with money in major units and the empty state only when there are none', async () => {
    rows = [row(1)];
    mount('/app/reservas');
    expect(await screen.findByText('19.99')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bookings'); // lang/*.json wins over the module catalog
    expect(screen.getByText('Fecha')).toBeTruthy(); // …and the module catalog fills the rest
    expect(screen.queryByText('Nothing here yet')).toBeNull();
    cleanup();
    rows = [];
    mount('/app/reservas');
    expect(await screen.findByText('Nothing here yet')).toBeTruthy();
  });

  it('AUD-14: past the last page it goes to the last page instead of an empty state with no controls', async () => {
    rows = Array.from({ length: 3 }, (_, i) => row(i + 1));
    mount('/app/reservas?page=5');
    expect(await screen.findAllByRole('row')).toHaveLength(4); // header + 3
    expect(screen.queryByText('Nothing here yet')).toBeNull();
    expect(requests('GET', '/api/reservas?page=1')).toHaveLength(1);
  });

  it('AUD-14: rows gone mid-request (total > 0, this page empty) is not "nothing here"', async () => {
    override = (method, url) =>
      method === 'GET' && url.pathname === '/api/reservas' ? json(200, { data: [], meta: { page: 1, perPage: 15, total: 5, lastPage: 1 } }) : undefined;
    mount('/app/reservas');
    expect(await screen.findByText('5 in total')).toBeTruthy();
    expect(screen.queryByText('Nothing here yet')).toBeNull();
  });

  it('AUD-18: delete is a confirmed alertdialog; a double click sends one DELETE', async () => {
    rows = [row(1), row(2)];
    const slow = gate();
    override = async (method) => {
      if (method !== 'DELETE') return undefined;
      await slow.promise;
      return undefined;
    };
    mount('/app/reservas');
    const [first] = await screen.findAllByRole('button', { name: 'Delete' });
    fireEvent.click(first!);
    const dialog = await screen.findByRole('alertdialog');
    const confirm = within(dialog).getByRole('button', { name: 'Delete' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(requests('DELETE', '/api/reservas/')).toHaveLength(1));
    slow.open();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(requests('DELETE', '/api/reservas/')).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull(); // no error after the success
  });

  it('AUD-21: a 401 (session ended) goes to the login instead of a generic error', async () => {
    override = (method, url) => (url.pathname === '/api/reservas' ? json(401, { error: { code: 'unauthenticated', message: 'auth.unauthenticated' } }) : undefined);
    mount('/app/reservas');
    expect(await screen.findByText('LOGIN SCREEN')).toBeTruthy();
  });

  it('AUD-21: lists go through the shared client (Accept-Language, same origin)', async () => {
    rows = [row(1)];
    mount('/app/reservas');
    await screen.findByText('19.99');
    const call = vi.mocked(fetch).mock.calls.find(([u]) => String(u).startsWith('/api/reservas'));
    const headers = new Headers((call?.[1] as RequestInit | undefined)?.headers);
    expect(headers.get('Accept-Language')).toBe('en');
    expect((call?.[1] as RequestInit | undefined)?.credentials).toBe('same-origin');
  });
});

describe('form', () => {
  async function fillCreate(): Promise<void> {
    mount('/app/reservas/new');
    await screen.findByRole('option', { name: 'Ana' });
    fireEvent.change(screen.getByLabelText(/Cliente/, { selector: 'select' }), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText(/Fecha/), { target: { value: '2026-03-05T09:30:45' } });
    fireEvent.change(screen.getByLabelText(/Personas/), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '19.99' } });
    fireEvent.change(screen.getByLabelText(/Estado/), { target: { value: 'confirmada' } });
  }

  it('sends money as integer cents and the datetime as UTC ISO', async () => {
    await fillCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(requests('POST', '/api/reservas')).toHaveLength(1));
    const body = requests('POST', '/api/reservas')[0]?.body as Record<string, unknown>;
    expect(body['total']).toBe(1999);
    expect(body['cliente_id']).toBe(7);
    expect(body['fecha']).toBe(new Date('2026-03-05T09:30:45').toISOString());
  });

  it('AUD-20: controls are the kit\'s, labelled and described through its Field', async () => {
    mount('/app/reservas/new');
    await screen.findByRole('option', { name: 'Ana' });
    const estado = screen.getByLabelText(/Estado/);
    expect(estado.tagName).toBe('SELECT');
    expect(estado.className).toContain('sb-select__control');
    expect(screen.getByLabelText(/Notas/).className).toContain('sb-control');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(estado.getAttribute('aria-invalid')).toBe('true'));
    const described = estado.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(described)?.textContent).toBe('This field is required.');
  });

  it('AUD-15: a 422 on a field the form does not show reaches the form-level alert', async () => {
    override = (method) => (method === 'POST' ? json(422, { error: { code: 'validation_failed' }, errors: { user_id: ['That user cannot book here.'] } }) : undefined);
    await fillCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('That user cannot book here.');
  });

  it('AUD-17: a sentence the server already translated is shown whole, even with a "?"', async () => {
    const sentence = '¿Seguro? Máximo 20 personas por mesa.';
    override = (method) => (method === 'POST' ? json(422, { error: { code: 'validation_failed' }, errors: { personas: [sentence] } }) : undefined);
    await fillCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it('AUD-21: editing keeps the seconds of a datetime (an untouched form saves the same instant)', async () => {
    rows = [row(1, { fecha: '2026-03-05T09:30:45.000Z' })];
    mount('/app/reservas/1/edit');
    const fecha = (await screen.findByLabelText(/Fecha/)) as HTMLInputElement;
    expect(fecha.value).toMatch(/T\d{2}:30:45(\.000)?$/);
    await screen.findByRole('option', { name: 'Ana' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(requests('PATCH', '/api/reservas/1')).toHaveLength(1));
    expect((requests('PATCH', '/api/reservas/1')[0]?.body as Record<string, unknown>)['fecha']).toBe('2026-03-05T09:30:45.000Z');
  });

  it('AUD-21: related options are searchable and the chosen one stays listed', async () => {
    rows = [row(1, { cliente_id: 9 })]; // 9 is not in the first page of options
    mount('/app/reservas/1/edit');
    const select = (await screen.findByLabelText(/^Cliente/, { selector: 'select' })) as HTMLSelectElement;
    await screen.findByRole('option', { name: 'Ana' });
    expect(select.value).toBe('9');
    fireEvent.change(screen.getByLabelText(/Search Cliente/), { target: { value: 'bru' } });
    await waitFor(() => expect(requests('GET', '/api/clientes?per_page=100&q=bru')).toHaveLength(1));
    expect(await screen.findByRole('option', { name: 'Bruno' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Ana' })).toBeNull();
    expect(select.value).toBe('9');
  });
});

describe('show and routes', () => {
  it('another user\'s row (404) reads as not found', async () => {
    mount('/app/reservas/99');
    expect(await screen.findByText('It does not exist or you have no access to it.')).toBeTruthy();
  });

  it('AUD-18: deleting from the detail page is one DELETE, then back to the list', async () => {
    rows = [row(1)];
    mount('/app/reservas/1');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const confirm = within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await screen.findByText('Nothing here yet');
    expect(requests('DELETE', '/api/reservas/1')).toHaveLength(1);
  });

  it('every module route requires a signed-in user', async () => {
    user = null;
    const { reservasModule } = (mods['routes'] ?? {}) as unknown as { reservasModule: { routes: { path: string; component: ComponentType }[] } };
    const { AuthProvider } = await import('@solobrand/react');
    for (const r of reservasModule.routes) {
      const at = r.path === '' ? '/app/reservas' : `/app/reservas/${r.path.replace(':id', '1')}`;
      render(
        createElement(
          AuthProvider,
          null,
          createElement(
            MemoryRouter,
            { initialEntries: [at] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: r.path === '' ? '/app/reservas' : `/app/reservas/${r.path}`, element: createElement(r.component) }),
              createElement(Route, { path: '/login', element: createElement('p', null, 'LOGIN SCREEN') }),
            ),
          ),
        ),
      );
      expect(await screen.findByText('LOGIN SCREEN'), r.path).toBeTruthy();
      expect(requests('GET', '/api/reservas')).toEqual([]);
      cleanup();
    }
  });
});
