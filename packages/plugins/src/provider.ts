/**
 * `pluginsProvider({ set })` wires a composition into the app:
 *  - binds the registry (`pluginsToken`);
 *  - `plugin:<id>` middleware: an inactive plugin's route is a 404;
 *  - mounts every plugin's routes behind its own `plugin:<id>` (a plugin cannot forget it);
 *  - subscribes every plugin's listeners, each one gated by the plugin being active;
 *  - `GET <prefix>/active` (public: which plugins are on, nothing else);
 *  - the administration routes (list, activate, deactivate, settings, public credits) ONLY when the app
 *    passes `authorize`: closed unless the app says who may configure.
 */
import { AppError, type Application, type Container, type ServiceProvider, type Token } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import { httpTokens, kernelRegistry, respond, type HttpContext, type Middleware, type Router } from '@solobrand/http';
import { createValidator, validationTokens, type Validator } from '@solobrand/validation';
import { actionActiveToken, publicCredits, setPublicCredits } from '@solobrand/actions';
import { pluginActionActive, pluginActionRoute, type PluginActionRouteOptions } from './actions.js';
import type { AppPluginEntry, PluginSet } from './compose.js';
import { contractsToken, createContractRegistry, type Provision } from './contracts.js';
import { limitedRouter, PLUGIN_LIMIT_FACTORY, pluginLimitFactory } from './limits.js';
import { pluginsMessages } from './messages.js';
import { createPluginRegistry, type LinkedServices, type PluginRegistry } from './registry.js';
import { guardedRouter } from './guarded-routes.js';
import { createSecretBox, isStrongAppKey } from './secrets.js';
import { oneRunToken, pluginsLackingToken, pluginsToken } from './provider-token.js';

export { pluginsToken };

export interface PluginsProviderOptions {
  readonly set: PluginSet;
  /** Who may list, activate, deactivate and configure plugins (the app's Administración). Absent ⇒ no admin routes. */
  readonly authorize?: (ctx: HttpContext) => boolean | Promise<boolean>;
  /** Named middleware before the admin routes (e.g. `['auth']`). */
  readonly adminMiddleware?: readonly string[];
  /** Where the routes live (default `/api/plugins`). */
  readonly prefix?: string;
  /** Secret binding for settings encryption (default `APP_KEY`). */
  readonly secretBinding?: string;
  /**
   * Contracts the app itself provides to its plugins (always on): the host's side of a plugin that
   * must not reach into the app (who is staff, the site's frame…). Declare the same names and
   * versions in the composition context (`provides`) so the generator checks them.
   */
  readonly provides?: readonly Provision[];
  /**
   * Which SoloBrand services are linked to the app (P24-114): `platformLinkedServices` from
   * `@solobrand/plugins/services`. With it, a plugin whose `services` are not all linked is not
   * turned on (409 `plugins.errors.service_unlinked`) and the list carries `servicesLinked` and each
   * service's quota. Absent: no check.
   */
  readonly linkedServices?: (container: Pick<Container, 'make' | 'has'>, fresh: boolean) => Promise<LinkedServices | null>;
  /**
   * The screen routes of the plugins' actions (A4): the runner's stores and permission check
   * (default: the app's D1 and its gate) and, for `who.buyer` actions, the request's buyer
   * (`currentBuyer` of @solobrand/buyers). Without `buyer`, a buyer action's route answers 401.
   */
  readonly actions?: PluginActionRouteOptions;
}

export function pluginGate(id: string): Middleware {
  return async (ctx, next) => {
    const registry = ctx.container.make(pluginsToken);
    if (!(await registry.isActive(id))) throw new AppError('not_found');
    return next();
  };
}

/**
 * Every route a plugin brings, as `pluginsProvider` mounts it: its `routes` (born signed-in), its
 * `publicRoutes` (the spelled-out exception) and the screen route of each of its actions with a
 * `route`, all behind `plugin:<id>`. Exported so the app's action contract test registers exactly
 * the same routes (M7/M12: the lock at run time covers plugins too).
 */
export function mountPluginRoutes(
  set: PluginSet,
  id: string,
  entry: AppPluginEntry,
  register: (routes: (router: Router) => void) => void,
  actions?: PluginActionRouteOptions,
): void {
  const routes = entry.routes;
  // Born signed-in (P24-249, guarded-routes.ts); `publicRoutes` is the spelled-out exception.
  if (routes !== undefined) register((r) => r.group({ middleware: [`plugin:${id}`] }, (g) => routes(guardedRouter(limitedRouter(g, id)))));
  const publicRoutes = entry.publicRoutes;
  if (publicRoutes !== undefined) register((r) => r.group({ middleware: [`plugin:${id}`] }, (g) => publicRoutes(limitedRouter(g, id))));
  // Its actions with a route: the route IS the action's screen adapter (runner, surface `ui`),
  // behind `plugin:<id>` and born signed-in like the rest (a public or buyer path stays open).
  const routed = set.actions.filter((a) => a.declaration.plugin === id && a.declaration.route !== null);
  if (routed.length > 0) {
    register((r) =>
      r.group({ middleware: [`plugin:${id}`] }, (g) => {
        const guarded = guardedRouter(limitedRouter(g, id));
        for (const action of routed) {
          const [method = 'POST', path = '/'] = (action.declaration.route ?? '').split(' ');
          const verb = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
          const route = guarded[verb](path, pluginActionRoute(action, actions)).name(`plugins.action.${action.declaration.id}`);
          // What its screen also runs (a limit per IP): the app's named middleware, declared in plugin.json.
          if (action.declaration.middleware.length > 0) route.middleware(...action.declaration.middleware);
          if (action.declaration.body_limit !== null) route.bodyLimit(action.declaration.body_limit);
        }
      }),
    );
  }
}

/** Every plugin's routes on one router (what the contract test checks). */
export function registerPluginRoutes(set: PluginSet, router: Router, actions?: PluginActionRouteOptions): void {
  for (const [id, entry] of set.entries) mountPluginRoutes(set, id, entry, (routes) => routes(router), actions);
}

export function pluginsProvider(options: PluginsProviderOptions): ServiceProvider {
  const prefix = options.prefix ?? '/api/plugins';
  const secretBinding = options.secretBinding ?? 'APP_KEY';
  const { set, linkedServices } = options;
  return {
    name: 'plugins',
    register(app: Application) {
      // Plugin id → the middleware its routes name and this app does not have (P24-325). The kernel tells
      // it while it is built, before it serves anything: that plugin does not start, the app does.
      const lacking = new Map<string, readonly string[]>();
      app.instance(pluginsLackingToken, lacking);
      app.i18n.add('en', pluginsMessages.en);
      app.i18n.add('es', pluginsMessages.es);
      // Every plugin's and theme's texts, as defaults: a text the app already has (its own
      // lang/, where an agency customizes a plugin's wording) is never overwritten.
      for (const locale of ['es', 'en'] as const) {
        const own = app.i18n.has?.bind(app.i18n);
        const texts = own === undefined ? set.messages[locale] : Object.fromEntries(Object.entries(set.messages[locale]).filter(([key]) => !own(locale, key)));
        app.i18n.add(locale, texts);
      }
      /**
       * One per request, on its container (P24-317), so routes, actions, listeners and contracts share one
       * view of the plugins and it dies with the request. The application's own (a listener told from
       * outside a request, a script) remembers nothing between questions.
       */
      const perRequest = <T>(token: Token<T>, build: (c: Container, once: boolean) => T): void => {
        let own: { readonly value: T } | null = null;
        app.bind(token, (c) => {
          if (c === app || !(c.has(httpTokens.context) || c.has(oneRunToken))) return (own ??= { value: build(app, false) }).value;
          const value = build(c, true);
          c.instance(token, value);
          return value;
        });
      };
      let box: ReturnType<typeof createSecretBox> | null = null;
      perRequest(pluginsToken, (c, once) => {
        if (!c.has(dbTokens.database)) throw new AppError('internal', 'plugins.errors.database_missing');
        const db: Database = c.make(dbTokens.database);
        const validator: Validator = c.has(validationTokens.validator) ? c.make(validationTokens.validator) : createValidator();
        return createPluginRegistry(set.plugins, {
          db,
          perRequest: once,
          appProvides: Object.fromEntries((options.provides ?? []).map((p) => [p.contract, p.version])),
          ...(linkedServices === undefined ? {} : { linked: (fresh: boolean) => linkedServices(c, fresh) }),
          // A service's name for people: `plugins.service.<id with _>` in the app's lang/ (es and en).
          serviceName: (service: string) => {
            const key = `plugins.service.${service.replace(/\./g, '_')}`;
            const has = app.i18n.has?.bind(app.i18n);
            if (has === undefined || !has('es', key) || !has('en', key)) return null;
            return { es: app.i18n.withLocale('es').t(key), en: app.i18n.withLocale('en').t(key) };
          },
          validator,
          lacking: () => lacking,
          clock: app.clock,
          secrets: () => {
            if (box === null) {
              const secret = app.env[secretBinding];
              if (!isStrongAppKey(secret)) throw new AppError('internal', 'plugins.errors.app_key_missing');
              box = createSecretBox(secret);
            }
            return box;
          },
        });
      });

      // The action runner's gate 1 for every plugin action, wherever it runs (doors A and B too).
      app.instance(actionActiveToken, pluginActionActive);

      perRequest(contractsToken, (c) => {
        const registry = c.make(pluginsToken);
        const own = (options.provides ?? []).map((provision) => ({ by: 'app', provision }));
        return createContractRegistry([...own, ...set.provisions], (id) => registry.isActive(id));
      });

      const k = kernelRegistry(app);
      k.middlewareFactory('plugin', (id) => pluginGate(id));
      k.middlewareFactory(PLUGIN_LIMIT_FACTORY, pluginLimitFactory(set.plugins, () => app.make(dbTokens.database)));
      const without = (id: string) => (names: readonly string[]): void => {
        // `plugin-limit:<id>/cart` is what its code calls `limit:cart`.
        const own = names.map((n) => n.replace(`${PLUGIN_LIMIT_FACTORY}:${id}/`, 'limit:'));
        lacking.set(id, [...new Set([...(lacking.get(id) ?? []), ...own])]);
        app.logger.error('plugins.not_started', { plugin: id, missing: own.join(', ') });
      };

      for (const [id, entry] of set.entries) {
        entry.register?.(app);
        mountPluginRoutes(set, id, entry, (routes) => k.routes(routes, { unresolved: without(id) }), options.actions);
        for (const [event, listener] of Object.entries(entry.listeners ?? {})) {
          app.events.on(event, async (payload, a) => {
            if (await a.make(pluginsToken).isActive(id)) await (listener as (p: unknown, app: Application) => void | Promise<void>)(payload, a);
          });
        }
      }

      k.routes((r) =>
        r.group({ prefix }, (g) => {
          g.get('/active', async (ctx) => respond({ ids: await ctx.container.make(pluginsToken).active() })).name('plugins.active');
          const authorize = options.authorize;
          if (authorize === undefined) return;
          const guard = async (ctx: HttpContext): Promise<PluginRegistry> => {
            if (!(await authorize(ctx))) throw new AppError('forbidden');
            return ctx.container.make(pluginsToken);
          };
          g.group({ middleware: [...(options.adminMiddleware ?? [])] }, (a) => {
            a.get('/', async (ctx) => respond(await (await guard(ctx)).states())).name('plugins.index');
            a.post('/:id/activate', async (ctx) => {
              const registry = await guard(ctx);
              await registry.activate(ctx.params['id'] ?? '');
              return respond({ id: ctx.params['id'], active: true });
            }).name('plugins.activate');
            a.post('/:id/deactivate', async (ctx) => {
              const registry = await guard(ctx);
              await registry.deactivate(ctx.params['id'] ?? '');
              return respond({ id: ctx.params['id'], active: false });
            }).name('plugins.deactivate');
            a.get('/:id/settings', async (ctx) => respond(await (await guard(ctx)).settings(ctx.params['id'] ?? ''))).name('plugins.settings.show');
            a.put('/:id/settings', async (ctx) => {
              const registry = await guard(ctx);
              return respond(await registry.configure(ctx.params['id'] ?? '', await ctx.body()));
            }).name('plugins.settings.update');
            // The owner's switch of its public actions that spend credits (P24-331): what each may spend, then on or off.
            const spending = (id: string) => set.actions.map((x) => x.declaration).filter((d) => d.plugin === id && d.public_credits !== null);
            const answer = async (ctx: HttpContext): Promise<Response> => respond(await publicCredits(ctx.container.make(dbTokens.database), spending(ctx.params['id'] ?? ''), ctx.app.clock.now()));
            a.get('/:id/public-credits', async (ctx) => {
              await guard(ctx);
              return answer(ctx);
            }).name('plugins.public_credits.show');
            a.put('/:id/public-credits/:action', async (ctx) => {
              await guard(ctx);
              const declaration = spending(ctx.params['id'] ?? '').find((d) => d.id === ctx.params['action']);
              if (declaration === undefined) throw new AppError('not_found');
              const body = await ctx.body();
              await setPublicCredits(ctx.container.make(dbTokens.database), declaration, { active: body['active'] === true, daily: body['daily'] }, ctx.app.clock.now());
              return answer(ctx);
            }).name('plugins.public_credits.update');
          });
        }),
      );
    },
  };
}
