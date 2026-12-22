/**
 * A plugin's actions at runtime (A4, M9):
 *
 *  - `pluginActionActive`: the runner's gate 1 for a plugin's action — while its plugin is off the
 *    action does not exist (`unknown_action`, as its routes are a 404). Every runner of the app (its
 *    MCP, the signed SoloBrand endpoint, its flows) passes it as `active`.
 *  - `pluginActionRoute`: the screen route of a plugin action that declares `route`, mounted by
 *    `pluginsProvider` behind `plugin:<id>` and born signed-in like every plugin route. It is the
 *    action's `screenAction` (surface `ui`): a plugin's write route no longer has code of its own;
 *    it is the action's screen adapter, recognized by `adaptedAction` (M7).
 *
 * Who calls: the request's team session (`principalOf`); on a `/api/buyer/…` route, the app's
 * buyer (`PluginActionRouteOptions.buyer`, `currentBuyer` of @solobrand/buyers); otherwise a guest.
 */
import {
  principalOf,
  requestRunnerOptions,
  screenAction,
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

/** Who calls a plugin action's screen route: the team session, else (for `who.buyer`) the app's buyer, else a guest. */
function principalFor(declaration: ActionDeclaration, options: PluginActionRouteOptions): (ctx: HttpContext) => Promise<ActionPrincipal> {
  return async (ctx) => {
    // A buyer action's route is under /api/buyer: the buyer of the request is who calls, even with a team
    // session open in the same browser (the store's owner buying in her own store).
    if (declaration.who.buyer === true && options.buyer !== undefined) {
      const buyer = await options.buyer(ctx);
      if (buyer !== null) return { kind: 'buyer', id: buyer.id, scopes: '*', via: { kind: 'app' } };
    }
    return principalOf(ctx);
  };
}

/**
 * The screen route of a plugin action: `screenAction` (so M7's runtime lock recognizes it by
 * identity, `adaptedAction`), with the plugin gate as gate 1 and the request's buyer for buyer
 * actions. The input is the query (GET, DELETE) or the body; the route's `:id` is the record (a
 * plugin action's route has no other param: manifest.ts).
 */
export function pluginActionRoute(action: RegisteredAction<HttpContext>, options: PluginActionRouteOptions = {}): ActionRouteHandler {
  const runner = options.runner ?? requestRunnerOptions;
  return screenAction(action, (ctx) => ({ ...runner(ctx), active: pluginActionActive }), principalFor(action.declaration, options));
}
