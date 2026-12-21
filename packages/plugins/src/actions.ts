/**
 * A plugin's actions at runtime (A4, M9):
 *
 *  - `pluginActionActive`: the runner's gate 1 for a plugin's action — while its plugin is off the
 *    action does not exist (`unknown_action`, as its routes are a 404). Every runner of the app (its
 *    MCP, the signed SoloBrand endpoint, its flows) passes it as `active`.
 *  - `pluginActionRoute`: the screen route of a plugin action that declares `route`, mounted by
 *    `pluginsProvider` behind `plugin:<id>` and born signed-in like every plugin route. It runs the
 *    action through the runner with surface `ui`: a plugin's write route no longer has code of its
 *    own; it is the action's screen adapter (`Router.routes()` reads its `action`).
 *
 * Who calls: the request's team session (`principalOf`); on a `/api/buyer/…` route, the app's
 * buyer (`PluginActionRouteOptions.buyer`, `currentBuyer` of @solobrand/buyers); otherwise a guest.
 */
import {
  actionResponse,
  createActionRunner,
  localeOfRequest,
  principalOf,
  requestRunnerOptions,
  type ActionDeclaration,
  type ActionPrincipal,
  type ActionRouteHandler,
  type RegisteredAction,
  type ScreenRunnerOptions,
} from '@solobrand/actions';
import type { HttpContext } from '@solobrand/http';
import { pluginsToken } from './provider-token.js';

/** Gate 1 for the app's runner: an action of a plugin that is off does not exist. The app's own always do. */
export async function pluginActionActive(declaration: ActionDeclaration, ctx: Pick<HttpContext, 'container'>): Promise<boolean> {
  if (declaration.plugin === null) return true;
  if (!ctx.container.has(pluginsToken)) return false;
  return ctx.container.make(pluginsToken).isActive(declaration.plugin);
}

export interface PluginActionRouteOptions {
  /** The stores, permission check and events of the runner (default: `requestRunnerOptions`, the app's D1). */
  readonly runner?: (ctx: HttpContext) => ScreenRunnerOptions;
  /** The signed-in buyer of the request, for actions with `who.buyer` (`currentBuyer` of @solobrand/buyers). */
  readonly buyer?: (ctx: HttpContext) => Promise<{ readonly id: number } | null>;
}

async function principalFor(ctx: HttpContext, declaration: ActionDeclaration, options: PluginActionRouteOptions): Promise<ActionPrincipal> {
  if (ctx.user !== null) return principalOf(ctx);
  if (declaration.who.buyer === true && options.buyer !== undefined) {
    const buyer = await options.buyer(ctx);
    if (buyer !== null) return { kind: 'buyer', id: buyer.id, scopes: '*', via: { kind: 'app' } };
  }
  return principalOf(ctx);
}

/** Copies own enumerable entries into a fresh object (never `__proto__` as a key with a meaning). */
function put(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * The screen route of a plugin action. Its input is the query (GET, DELETE) or the JSON body, with
 * the route's params on top (`:id` is the record; any other param, e.g. `:code`, is an input field
 * like the rest — the runner validates it against the declaration).
 */
export function pluginActionRoute(action: RegisteredAction<HttpContext>, options: PluginActionRouteOptions = {}): ActionRouteHandler {
  const declaration = action.declaration;
  const handler = async (ctx: HttpContext): Promise<Response> => {
    const runner = createActionRunner<HttpContext>({ ...(options.runner ?? requestRunnerOptions)(ctx), active: pluginActionActive, actions: [action] });
    const input: Record<string, unknown> = {};
    const source: Iterable<[string, unknown]> = ctx.method === 'GET' || ctx.method === 'DELETE' ? ctx.query.entries() : Object.entries(await ctx.body());
    for (const [k, v] of source) put(input, k, v);
    for (const [k, v] of Object.entries(ctx.params)) put(input, k, v);
    // Only the route says which row: an `id` in the body or the query never picks it.
    if (ctx.params['id'] === undefined) delete input['id'];
    const result = await runner.run(declaration.id, input, { principal: await principalFor(ctx, declaration, options), surface: 'ui', context: ctx, locale: localeOfRequest(ctx.request) });
    return actionResponse(result);
  };
  return Object.defineProperty(handler, 'action', { value: declaration.id, enumerable: true }) as ActionRouteHandler;
}
