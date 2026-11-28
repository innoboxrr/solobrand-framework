export type * from './contracts.js';
export { FormRequest } from './contracts.js';
import { notImplemented, token } from '@solobrand/core';
import type { Envelope, HttpContext, HttpTokens, Kernel, KernelOptions, Router } from './contracts.js';

export const httpTokens: HttpTokens = {
  context: token<HttpContext>('http.context'),
  router: token<Router>('http.router'),
};

/** Implemented by F1 (P24-56). */
export function createKernel(_options: KernelOptions): Kernel {
  return notImplemented('F1 http');
}

/** `{ data, message?, meta? }` with a status. Implemented here: it is the contract. */
export function respond<T>(data: T, status = 200, extra: Omit<Envelope<T>, 'data'> = {}): Response {
  return Response.json({ data, ...extra } satisfies Envelope<T>, { status });
}
