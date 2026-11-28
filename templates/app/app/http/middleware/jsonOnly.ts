/**
 * Example middleware: refuses writes whose body is not JSON (415).
 * `sb make:middleware Name` writes a new one next to this.
 */
import type { Middleware } from '@solobrand/http';

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const jsonOnly: Middleware = async (ctx, next) => {
  if (WRITES.has(ctx.method)) {
    const type = ctx.request.headers.get('content-type') ?? '';
    const hasBody = ctx.request.headers.get('content-length') !== '0' && ctx.request.body !== null;
    if (hasBody && !type.toLowerCase().startsWith('application/json')) {
      return Response.json({ data: null, message: ctx.app.i18n.t('app.errors.json_only') }, { status: 415 });
    }
  }
  return next();
};
