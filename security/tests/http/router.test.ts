/** T-AC-3, T-ST-1 — routing tricks: alternate spellings of a protected path, decoded params. */
import { describe, expect, it } from 'vitest';
import { createApplication } from '@solobrand/core';
import { AppError } from '@solobrand/core';
import { createKernel, respond } from '../targets.js';
import { APP } from '../helpers/context.js';

const exec = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
const seen: string[] = [];

const kernel = createKernel({
  app: createApplication({ env: {}, logger: { debug() {}, info() {}, warn() {}, error() {} } }),
  routes: (r) => {
    r.group({ prefix: '/admin', middleware: ['deny'] }, (g) => {
      g.get('/users', () => respond({ secret: true }));
    });
    r.get('/files/:key', (ctx) => {
      seen.push(ctx.params['key'] ?? '');
      return respond({ key: ctx.params['key'] });
    });
  },
  middleware: { deny: async () => { throw new AppError('forbidden'); } },
});
const get = (path: string, method = 'GET') => kernel.fetch(new Request(APP + path, { method }), {}, exec);

describe('a protected route has no unprotected spelling (T-AC-3)', () => {
  it.each(['/admin/users', '/admin/users/', '//admin/users', '/admin//users', '/ADMIN/users', '/admin/./users', '/x/../admin/users', '/admin/users%2F', '/%61dmin/users', '/admin/users;x=1', '/admin/users?x'])(
    '%s never returns the handler’s data',
    async (path) => {
      const res = await get(path);
      expect(await res.text()).not.toContain('secret');
    },
  );

  it.each(['PROPFIND', 'PURGE', 'FOO'])('%s is never routed to the handler', async (method) => {
    const res = await get('/admin/users', method);
    expect(await res.text()).not.toContain('secret');
  });

  it('HEAD runs the same middleware as GET', async () => {
    expect((await get('/admin/users', 'HEAD')).status).toBe(403);
  });
});

describe('params are URI-decoded (T-ST-1 — storage must validate keys)', () => {
  // Not a router bug: Laravel decodes too. Recorded so storage knows it receives "../../x".
  it('a plain :param can carry ../ and / once decoded', async () => {
    seen.length = 0;
    await get('/files/..%2F..%2Fusers%2F2%2Favatar.png');
    expect(seen[0]).toBe('../../users/2/avatar.png');
  });

  it('malformed percent-encoding is a 404, not a crash', async () => {
    expect((await get('/files/%E0%A4%A')).status).toBe(404);
  });
});
