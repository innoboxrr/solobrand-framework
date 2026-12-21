/**
 * @solobrand/http — public contracts (FROZEN by F0).
 *
 * The Worker entry is `createKernel(...)`, which returns `{ fetch }`. A route
 * points at a FormRequest class: the request validates, authorizes and handles;
 * there is no fat controller to drift.
 */
import type { Application, Container, Token } from '@solobrand/core';
import type { Input, RuleSet } from '@solobrand/validation';

export type Method = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';

/** The authenticated principal, whatever guard produced it (session or token). */
export interface Principal {
  readonly id: number;
  readonly email: string;
  readonly emailVerifiedAt: string | null;
  /** 'session' | 'token'. A token carries its scopes; a session carries all. */
  readonly via: 'session' | 'token';
  readonly scopes: readonly string[] | '*';
}

export interface HttpContext {
  readonly request: Request;
  readonly url: URL;
  readonly method: Method;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly app: Application;
  /** Request-scoped container: request singletons die with the request. */
  readonly container: Container;
  /** The Worker execution context (waitUntil). */
  readonly execution: ExecutionContext;
  user: Principal | null;
  readonly locals: Map<string | symbol, unknown>;
  /** Parsed body (JSON or form). Read once, cached. Raises payload_too_large past the limit. */
  body(): Promise<Input>;
  /** The client address as Cloudflare saw it (CF-Connecting-IP), never X-Forwarded-For. */
  readonly ip: string | null;
}

export type Next = () => Promise<Response>;
export type Middleware = (ctx: HttpContext, next: Next) => Promise<Response>;
export type Handler = (ctx: HttpContext) => Promise<Response> | Response;

/** The response envelope, same as SoloBrand: `{ data, message?, errors?, meta? }`. */
export interface Envelope<T = unknown> {
  readonly data: T;
  readonly message?: string;
  readonly errors?: Readonly<Record<string, readonly string[]>>;
  readonly meta?: Readonly<Record<string, unknown>>;
}

/**
 * Laravel's FormRequest: rules + authorize + handle. `handle` returns data
 * (wrapped in the envelope) or a Response. `authorize` defaults to FALSE:
 * a request that forgets it is closed, not open.
 */
export abstract class FormRequest<TOut = unknown> {
  /** 200 by default; 201 for store actions. */
  readonly status: number = 200;
  rules(_ctx: HttpContext): RuleSet | Promise<RuleSet> {
    return {};
  }
  authorize(_ctx: HttpContext): boolean | Promise<boolean> {
    return false;
  }
  abstract handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<TOut | Response> | TOut | Response;
}

export type FormRequestClass = new () => FormRequest;

export type Action = FormRequestClass | Handler;

export interface RouteDefinition {
  name(name: string): RouteDefinition;
  middleware(...names: string[]): RouteDefinition;
  /** Per-route limiter: `throttle('login')`. */
  throttle(limiter: string): RouteDefinition;
  /**
   * This route's cap for `ctx.body()`, in bytes, instead of the kernel's `maxBody`
   * (1 MiB by default): `router.post('/import', ImportRequest).bodyLimit(4 * 1024 * 1024)`.
   * It may raise or lower the cap for THIS route only; every other route keeps the global
   * one. At most `MAX_ROUTE_BODY` (16 MiB): the body is parsed in memory.
   */
  bodyLimit(bytes: number): RouteDefinition;
}

export interface GroupOptions {
  readonly prefix?: string;
  readonly middleware?: readonly string[];
  readonly name?: string;
}

export interface Router {
  get(path: string, action: Action): RouteDefinition;
  post(path: string, action: Action): RouteDefinition;
  put(path: string, action: Action): RouteDefinition;
  patch(path: string, action: Action): RouteDefinition;
  delete(path: string, action: Action): RouteDefinition;
  group(options: GroupOptions, routes: (router: Router) => void): void;
  /** index/show/store/update/destroy → `Index<Name>Request`… from the map. */
  resource(name: string, actions: Partial<Record<'index' | 'show' | 'store' | 'update' | 'destroy', Action>>): void;
  /** Builds a URL from a route name. */
  url(name: string, params?: Readonly<Record<string, string | number>>): string;
  /** Every route registered, in order (optional; the framework's router has it): CONTRACT-CHANGES A3. */
  routes?(): readonly RegisteredRoute[];
}

/** One registered route, as `Router.routes()` lists it. */
export interface RegisteredRoute {
  readonly method: Exclude<Method, 'HEAD' | 'OPTIONS'>;
  /** The full path with group prefixes: `/api/bookings/:id`. */
  readonly path: string;
  readonly name: string | null;
  /** Group middleware first, then the route's own. */
  readonly middleware: readonly string[];
  readonly handler: Action;
  /** The id of the action the handler adapts (its `action` mark), or null. */
  readonly action: string | null;
}

/** Named middleware and named limiters, like Laravel's Kernel. */
export interface KernelOptions {
  readonly app: Application;
  readonly routes: (router: Router) => void;
  readonly middleware?: Readonly<Record<string, Middleware>>;
  /** Runs on every request, in order, before routing (secure headers, CORS, CSRF, session). */
  readonly global?: readonly string[];
  readonly limiters?: Readonly<Record<string, RateLimit>>;
  /** Max body size in bytes (default 1 MiB). */
  readonly maxBody?: number;
}

export interface RateLimit {
  readonly max: number;
  readonly perSeconds: number;
  /** What a request is counted by (default: user id, else IP). */
  readonly key?: (ctx: HttpContext) => string;
}

export interface Kernel {
  fetch(request: Request, env: Readonly<Record<string, unknown>>, ctx: ExecutionContext): Promise<Response>;
}

export interface HttpTokens {
  readonly context: Token<HttpContext>;
  readonly router: Token<Router>;
}
