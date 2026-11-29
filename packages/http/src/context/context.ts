/**
 * The per-request HttpContext. `createContext` is public so middleware
 * (and the security sub-front's tests) can build one without a kernel.
 */
import { AppError } from '@solobrand/core';
import type { Application, Container } from '@solobrand/core';
import type { Input } from '@solobrand/validation';
import type { HttpContext, Method, Principal } from '../contracts.js';
import { parseBody } from './body.js';

export const DEFAULT_MAX_BODY = 1024 * 1024;
/**
 * The most a route may allow with `.bodyLimit()`: 16 MiB. `ctx.body()` parses JSON in
 * memory, and a Worker isolate has 128 MB for the request, the parse and the app.
 * Larger uploads go to `@solobrand/storage` as a stream, never through `ctx.body()`.
 */
export const MAX_ROUTE_BODY = 16 * 1024 * 1024;

export const METHODS: readonly Method[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

export function isMethod(value: string): value is Method {
  return (METHODS as readonly string[]).includes(value);
}

export interface CreateContextOptions {
  readonly request: Request;
  readonly app: Application;
  /** Defaults to `app.scope()`. */
  readonly container?: Container;
  readonly execution?: ExecutionContext;
  readonly params?: Readonly<Record<string, string>>;
  /** Body cap in bytes (default 1 MiB). */
  readonly maxBody?: number;
  readonly user?: Principal | null;
  /**
   * Accept a verb outside `Method` (PROPFIND, a made-up one). The kernel sets it so an
   * unknown verb still runs the GLOBAL middleware (security headers, CORS) before its
   * 404/405 (AUD-36); such a context never reaches a route. `ctx.method` is then the
   * verb as sent, upper-cased.
   */
  readonly allowUnknownMethod?: boolean;
}

const noopExecution = {
  waitUntil(): void {},
  passThroughOnException(): void {},
} as unknown as ExecutionContext;

export class Context implements HttpContext {
  readonly request: Request;
  readonly url: URL;
  readonly method: Method;
  /** Set by the kernel once the route matched. */
  params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly app: Application;
  readonly container: Container;
  readonly execution: ExecutionContext;
  user: Principal | null;
  readonly locals = new Map<string | symbol, unknown>();
  readonly ip: string | null;
  private maxBody: number;
  private parsed: Promise<Input> | null = null;

  constructor(options: CreateContextOptions) {
    const method = options.request.method.toUpperCase();
    if (!isMethod(method) && options.allowUnknownMethod !== true) {
      throw new AppError('internal', 'errors.method_unsupported', { params: { method } });
    }
    this.request = options.request;
    this.url = new URL(options.request.url);
    // Only an unrouted context (allowUnknownMethod) holds a verb outside Method.
    this.method = method as Method;
    this.params = options.params ?? {};
    this.query = this.url.searchParams;
    this.app = options.app;
    this.container = options.container ?? options.app.scope();
    this.execution = options.execution ?? noopExecution;
    this.user = options.user ?? null;
    this.maxBody = options.maxBody ?? DEFAULT_MAX_BODY;
    // Only Cloudflare's header: X-Forwarded-For / X-Real-IP are client-controlled.
    const ip = options.request.headers.get('cf-connecting-ip');
    this.ip = ip && ip.trim() !== '' ? ip.trim() : null;
  }

  /**
   * The matched route's own cap (`.bodyLimit()`), set by the kernel once it knows the
   * route. Only before the body is read: a cap never changes under a parse in flight.
   */
  useRouteBodyLimit(bytes: number): void {
    if (this.parsed === null) this.maxBody = bytes;
  }

  body(): Promise<Input> {
    this.parsed ??= parseBody(this.request, this.maxBody);
    return this.parsed;
  }
}

export function createContext(options: CreateContextOptions): HttpContext {
  return new Context(options);
}
