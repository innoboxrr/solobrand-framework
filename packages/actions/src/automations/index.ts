/**
 * Automations made from the app's own catalog (P26-22-F2, piece 4): when this happens, run that
 * action. A person who manages the app makes them on its screens; no code, no other service.
 *
 *   // bootstrap/app.ts → providers()
 *   automationsProvider({ actions: [...actions, ...plugins.actions], models: spec.models, plugins: plugins.plugins, authorize: isManager }),
 *
 * It listens to the events the app sends to its CRM, to the ones its plugins tell each other (`app.events`)
 * and to its cron, and mounts `/api/automations`; `<Automations />` of
 * `@solobrand/react` is the page.
 *
 * What holds:
 * - **It runs as the person who made it**, through the same runner as every other surface (`flow`):
 *   their permissions of today, their rows, the audit in their name. Each time, the app checks that they
 *   are still there and still manage it (`authorize`, or the gate's `automations.manage` or
 *   `team.manage`); if not, it turns off.
 *   Nobody edits another's automation nor answers for them: it would be acting as someone else.
 * - **Only what the developer opened runs alone.** `autonomy: auto` runs; `assisted` (what a change is
 *   by default) is prepared and waits for that person's click; `manual` cannot be automated, and what
 *   needs a confirmation always gets it from them.
 * - **Credits are the owner's, with the cap** of that person and day: without one, the action is not
 *   offered and does not run.
 * - **What an event carries is data.** It only fills the fields the person chose, and the action checks
 *   them like anyone's input.
 * - **Once per event**, 60 runs an hour for each automation, and never in a circle.
 *
 * The app's cron brings the schedules and what was left for later; an event's run starts right away,
 * in the request's `waitUntil`.
 */
import { authTokens } from '@solobrand/auth';
import { applicationIn, AppError, type Application, type Container, type ServiceProvider } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { createContext, httpTokens, kernelRegistry, type HttpContext, type Principal } from '@solobrand/http';
import { PLATFORM_EVENT_EMITTED, platformExecutionToken, scrubData, ulid, type PlatformEventEmitted } from '@solobrand/platform';
import type { ActionCall, ActionDeclaration, ActionInput, ActionPrincipal, ActionResult, ActionSpec, RegisteredAction, RunOptions } from '../contracts.js';
import { defineAction } from '../define.js';
import { parseActionFields } from '../fields.js';
import { gateCan, requestRunnerOptions, screenAction, type ActionRouteHandler, type ScreenRunnerOptions } from '../http.js';
import { createActionRunner } from '../runner.js';
import { SCHEDULE_TICK, type ScheduleTick } from '../schedule.js';
import { approves, automatable, fill, holds, parseDefinition, placesOf, type AutomationEvent, type Fired } from './definition.js';
import { automationEvents, type AutomationEventSources } from './events.js';
import { automationStore, CHAIN_MAX, type Automation, type AutomationRun, type AutomationStore, type RunView } from './store.js';

export type { AutomationCondition, AutomationDefinition, AutomationEvent, AutomationTrigger } from './definition.js';
export { AUTOMATION_RUNS_TABLE, AUTOMATIONS_MAX, AUTOMATIONS_TABLE, RUNS_PER_HOUR, type RunStatus } from './store.js';
export { automationEvents, type AutomationEventSources };

/** Who makes and answers automations: this permission, or `team.manage`. */
export const AUTOMATIONS_PERMISSION = 'automations.manage';
/** Runs one tick of the cron takes. */
const PER_TICK = 25;
const HISTORY = 50;
/** Tries of a run that found something unavailable, and what it waits before each one more. */
const TRIES = 3;
const BACKOFF_MS = 5 * 60_000;

export interface AutomationsProviderOptions extends Omit<AutomationEventSources, 'actions'> {
  /** The app's registry and its plugins'. Only changes with `flow` in `surfaces` and an autonomy other than `manual` are offered. */
  readonly actions: readonly RegisteredAction<HttpContext>[];
  /** Events of the app that its models (`app.json`), actions and plugins do not declare (`crm.sale.paid`…). */
  readonly events?: readonly AutomationEvent[];
  /**
   * Who manages the app, by its own rule (the one it gives `pluginsProvider`). It is asked with the
   * request of whoever is there, and again with the person of each run: read `ctx.user`. Without it, or
   * when it says no, the gate's `automations.manage` or `team.manage`.
   */
  authorize?(ctx: HttpContext): boolean | Promise<boolean>;
  /** Default `/api/automations`; the page's `endpoint` is the same. */
  readonly prefix?: string;
  /** The routes' middleware. Default `['auth']`. */
  readonly middleware?: readonly string[];
  runnerOptions?(ctx: HttpContext): ScreenRunnerOptions;
}

/** The automations that led to what this container is doing, or to this event told inside the app. */
const chains = new WeakMap<Container | object, readonly number[]>();

/** The app as a run sees it: what it tells the others (`ctx.app.events.emit`) says which automations led there. */
function appOf(app: Application, chain: readonly number[]): Application {
  const events: Application['events'] = {
    on: (event, listener) => app.events.on(event, listener),
    emit: (event, payload) => {
      if (typeof payload === 'object' && payload !== null) chains.set(payload, chain);
      return app.events.emit(event, payload);
    },
  };
  return Object.create(app, { events: { value: events, enumerable: true } }) as Application;
}

const storeOf = (ctx: { readonly container: Container }): AutomationStore => automationStore(ctx.container.make(dbTokens.database));

export function automationsProvider(options: AutomationsProviderOptions): ServiceProvider {
  const registry = new Map(options.actions.filter((a) => automatable(a.declaration)).map((a) => [a.declaration.id, a]));
  const declared = automationEvents(options);
  const known: readonly AutomationEvent[] = [...declared, ...(options.events ?? []).filter((e) => !declared.some((d) => d.event === e.event))];
  const events = new Set(known.map((e) => e.event));
  /**
   * What plugins tell inside the app and nobody sends to the CRM: `events.emits` of their manifests, and
   * what the app adds. An event of a model or an action is heard on its way to the CRM, once.
   */
  const inside = new Set([...(options.plugins ?? []).flatMap((p) => p.events.emits), ...(options.events ?? []).map((e) => e.event)]);
  for (const e of automationEvents({ actions: options.actions, ...(options.models !== undefined ? { models: options.models } : {}) })) inside.delete(e.event);
  const base = options.runnerOptions ?? requestRunnerOptions;
  const prefix = options.prefix ?? '/api/automations';

  /** Whether the person of this request manages the app. */
  const manages = async (principal: ActionPrincipal, ctx: HttpContext): Promise<boolean> => ctx.user !== null && ((await options.authorize?.(ctx)) === true || (await gateCan(principal, AUTOMATIONS_PERMISSION, ctx)));
  const runnerOptions = (ctx: HttpContext): ScreenRunnerOptions => {
    const own = base(ctx);
    // Only for managing them: what an action asks of its person is the app's to answer, as always.
    return { ...own, can: (principal, permission, c) => (permission === AUTOMATIONS_PERMISSION ? manages(principal, c) : (own.can?.(principal, permission, c) ?? false)) };
  };

  // ── Running ──────────────────────────────────────────────────────────

  /** A request of nobody's browser, as that person: no cookie, no body, its own container. */
  function contextFor(app: Application, user: Principal, execution: ExecutionContext, chain: readonly number[]): HttpContext {
    const container = app.scope();
    const ctx = createContext({ request: new Request(`${app.make(authTokens.config).appUrl}${prefix}`, { method: 'POST' }), app: appOf(applicationIn(app, container), chain), container, execution, user });
    container.instance(httpTokens.context, ctx);
    container.instance(platformExecutionToken, execution);
    chains.set(container, chain);
    return ctx;
  }

  const asPerson = (user: Principal): ActionPrincipal => ({ kind: 'user', id: user.id, scopes: '*', via: { kind: 'app' } });

  /** The person an automation runs as, today: null when they are gone or no longer manage the app. */
  async function personOf(app: Application, a: Automation, execution: ExecutionContext, chain: readonly number[]): Promise<HttpContext | null> {
    const row = await app.make(dbTokens.database).first<{ id: number; email: string; email_verified_at: string | null }>('SELECT id, email, email_verified_at FROM users WHERE id = ?', [a.created_by]);
    if (row === null) return null;
    // As from their session: it is what their permissions are read with.
    const user: Principal = { id: Number(row.id), email: row.email, emailVerifiedAt: row.email_verified_at, via: 'session', scopes: '*' };
    const ctx = contextFor(app, user, execution, chain);
    return (await manages(asPerson(user), ctx)) ? ctx : null;
  }

  /** The action of a run, through the runner, as whoever `ctx` is. */
  function act(ctx: HttpContext, a: Automation, run: AutomationRun, how: Partial<Pick<RunOptions, 'preview' | 'confirm' | 'confirmation_id' | 'idempotency_key'>>): Promise<ActionResult> {
    const action = registry.get(run.action);
    const runner = createActionRunner<HttpContext>({ ...runnerOptions(ctx), actions: action === undefined ? [] : [action] });
    return runner.run(run.action, run.input, { principal: asPerson(ctx.user as Principal), surface: 'flow', context: ctx, locale: a.locale, ...how });
  }

  /** What it says of a failure: the message and what each field had. */
  function why(result: ActionResult): { readonly code: string; readonly message: string } {
    const fields = Object.entries(result.error?.fields ?? {}).map(([f, m]) => `${f}: ${m.join(' ')}`);
    return { code: result.error?.code ?? 'failed', message: [result.error?.message ?? '', ...fields].join(' ').trim() };
  }

  /** One queued run, from claim to end. */
  async function process(app: Application, id: number, execution: ExecutionContext): Promise<void> {
    const store = automationStore(app.make(dbTokens.database));
    const now = (): Date => app.clock.now();
    const run = await store.claim(id, 'queued', now());
    if (run === null) return;
    try {
      const a = await store.find(run.automation_id);
      if (a === null) return;
      const ctx = await personOf(app, a, execution, run.chain);
      if (ctx === null) {
        await store.finish(id, 'running', 'failed', now(), { code: 'person' });
        await store.turn(a, false, now(), 'person');
        return;
      }
      // The declaration of today decides, not the one it was made with.
      const decl = registry.get(run.action)?.declaration;
      if (decl !== undefined && approves(decl)) return await store.putBack(id, 'waiting', now());
      const result = await act(ctx, a, run, { idempotency_key: `flow_run_${id}` });
      if (result.ok) await store.finish(id, 'running', 'done', now());
      else if ((result.error?.code === 'unavailable' || result.error?.code === 'rate_limited') && run.attempts < TRIES) await store.putBack(id, 'queued', new Date(now().getTime() + BACKOFF_MS * 2 ** (run.attempts - 1)));
      else await store.finish(id, 'running', 'failed', now(), why(result));
    } catch (error) {
      app.logger.error('automations.run_failed', { run: id, error: error instanceof Error ? error.message : 'unknown' });
      await store.finish(id, 'running', 'failed', now(), { code: 'failed' });
    }
  }

  /** Writes the run of an automation for what fired; its id when it can start now. */
  async function enqueue(app: Application, a: Automation, fired: Fired, chain: readonly number[]): Promise<number | null> {
    const decl = registry.get(a.action)?.declaration;
    const waits = decl !== undefined && approves(decl);
    const id = await automationStore(app.make(dbTokens.database)).enqueue(a, fired.event.id, fill(a.input, fired), chain, waits ? 'waiting' : 'queued', app.clock.now());
    return waits ? null : id;
  }

  /** Starts what listens to an event. Without a request to go on after, the cron takes the runs. */
  async function fire(app: Application, fired: Fired, chain: readonly number[], execution: ExecutionContext | null): Promise<void> {
    const store = automationStore(app.make(dbTokens.database));
    const ids: number[] = [];
    for (const a of await store.listening(fired.event.type)) {
      if (!holds(a.when, fired)) continue;
      if (chain.includes(a.id) || chain.length >= CHAIN_MAX) {
        app.logger.warn('automations.circle', { automation: a.id, chain });
        continue;
      }
      const id = await enqueue(app, a, fired, chain);
      if (id !== null) ids.push(id);
    }
    if (execution !== null && ids.length > 0) {
      execution.waitUntil(
        (async () => {
          for (const id of ids) await process(app, id, execution);
        })(),
      );
    }
    // An event that declares no fields shows, from the first one on, the names (never the values) it brought.
    if (known.find((e) => e.event === fired.event.type)?.places.length === 0) await store.learn(fired.event.type, placesOf(fired));
  }

  async function onEvent({ event, container, execution }: PlatformEventEmitted, app: Application): Promise<void> {
    if (!events.has(event.type)) return;
    await fire(app, { event: { type: event.type, id: event.id, at: event.occurredAt }, data: event.data, contact: event.contact ?? {} }, chains.get(container) ?? [], execution);
  }

  /** An event told inside the app: it has no id (each telling is one) nor a request. */
  async function onInside(type: string, payload: unknown, app: Application): Promise<void> {
    const isObject = typeof payload === 'object' && payload !== null;
    const now = app.clock.now();
    const data = scrubData(isObject && !Array.isArray(payload) ? payload : { value: payload ?? null }) as Fired['data'];
    await fire(app, { event: { type, id: ulid(now.getTime()), at: now.toISOString() }, data, contact: {} }, isObject ? (chains.get(payload) ?? []) : [], null);
  }

  async function onTick({ at, daily }: ScheduleTick, app: Application): Promise<void> {
    const store = automationStore(app.make(dbTokens.database));
    await store.sweep(app.clock.now(), daily);
    for (const { automation, slot } of await store.due(at)) {
      const type = automation.trigger.type === 'schedule' ? `schedule.${automation.trigger.every}` : 'schedule';
      await enqueue(app, automation, { event: { type, id: slot, at: at.toISOString() }, data: {}, contact: {} }, []);
    }
    // What the actions leave for later is part of the tick.
    const left: Promise<unknown>[] = [];
    const execution = { waitUntil: (p: Promise<unknown>) => void left.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
    for (const id of await store.ready(app.clock.now(), PER_TICK)) await process(app, id, execution);
    await Promise.allSettled(left);
  }

  // ── Managing: actions of the app's screens, like any other ───────────

  const me = (call: ActionCall<HttpContext>): number => call.principal.id ?? 0;
  const mine = (call: ActionCall<HttpContext>, a: Automation): boolean => a.created_by === me(call);

  /** The events, with the fields seen of the ones that declare none. */
  async function withLearned(store: AutomationStore): Promise<readonly AutomationEvent[]> {
    const learned = await store.learned();
    return known.map((e) => (e.places.length > 0 ? e : { event: e.event, places: learned.get(e.event) ?? [] }));
  }

  /** What this person may automate today, with their permissions and the caps. */
  async function offered(ctx: HttpContext): Promise<ReadonlyMap<string, ActionDeclaration>> {
    const runner = createActionRunner<HttpContext>({ ...runnerOptions(ctx), actions: [...registry.values()] });
    const all = await runner.available({ principal: asPerson(ctx.user as Principal), surface: 'flow', context: ctx });
    return new Map(all.map((d) => [d.id, d]));
  }

  async function parsed(call: ActionCall<HttpContext>, input: ActionInput) {
    const result = parseDefinition(input, { actions: await offered(call.context), events });
    if (!result.ok) throw new AppError('validation_failed', 'validation.failed', { errors: result.fields });
    return result.definition;
  }

  const DEFINITION = { name: 'string|max:120', trigger: 'json', when: 'json|sometimes|nullable', action: 'string|max:140', input: 'json|sometimes|nullable' } as const;
  const spec = (es: string, en: string, rest: Omit<ActionSpec, 'label' | 'who' | 'surfaces'>): ActionSpec => ({ label: { es, en }, who: { permission: AUTOMATIONS_PERMISSION }, surfaces: ['ui'], ...rest });

  const loadAutomation = async (call: ActionCall<HttpContext>, id: string | number): Promise<Automation | null> => storeOf(call.context).find(Number(id));
  const loadWaiting = async (call: ActionCall<HttpContext>, id: string | number): Promise<AutomationRun | null> => storeOf(call.context).waitingFor(Number(id), me(call));

  const list = defineAction<HttpContext>(
    'automations.list_automations',
    spec('Ver automatizaciones', 'See automations', { kind: 'read', risk: 'safe', undone_by: 'nothing' }),
    {
      handle: async (call) => {
        const store = storeOf(call.context);
        const automations = await store.list();
        const byId = new Map(automations.map((a) => [a.id, a]));
        const people = await emails(call.context, automations);
        const label = (id: string): string => registry.get(id)?.declaration.label[call.locale] ?? id;
        return {
          automations: automations.map((a) => ({
            id: a.id,
            name: a.name,
            trigger: a.trigger,
            when: a.when,
            action: a.action,
            action_label: label(a.action),
            input: a.input,
            enabled: a.enabled,
            stopped: a.stopped,
            mine: mine(call, a),
            by: people.get(a.created_by) ?? null,
          })),
          runs: (await store.history(me(call), HISTORY)).flatMap((r) => runView(call, r, byId.get(r.automation_id))),
          events: await withLearned(store),
          actions: [...(await offered(call.context)).values()].map((d) => actionView(d, call.locale)),
        };
      },
    },
  );

  const create = defineAction<HttpContext>(
    'automations.create_automation',
    spec('Crear automatización', 'Create automation', { input: DEFINITION, risk: 'review', undone_by: 'automations.delete_automation', status: 201 }),
    {
      rules: () => null,
      handle: async (call, input) => {
        const id = await storeOf(call.context).create(await parsed(call, input), { id: me(call), locale: call.locale }, call.context.app.clock.now());
        if (id === null) throw new AppError('conflict', 'actions.automations.too_many');
        return { id };
      },
    },
  );

  const update = defineAction<HttpContext, Automation>(
    'automations.update_automation',
    spec('Cambiar automatización', 'Change automation', { record: 'Automation', input: DEFINITION, risk: 'review', undone_by: 'automations.update_automation' }),
    {
      load: loadAutomation,
      // It runs as its person: another's change would be acting as them.
      authorize: (call, a) => a !== null && mine(call, a),
      rules: () => null,
      previous: (_call, _input, a) => a,
      handle: async (call, input, a) => {
        const { id } = a as Automation;
        await storeOf(call.context).update(id, await parsed(call, input), call.locale, call.context.app.clock.now());
        return { id };
      },
    },
  );

  const remove = defineAction<HttpContext, Automation>(
    'automations.delete_automation',
    spec('Borrar automatización', 'Delete automation', { record: 'Automation', risk: 'confirm', undone_by: 'irreversible' }),
    {
      load: loadAutomation,
      previous: (_call, _input, a) => a,
      handle: async (call, _input, a) => {
        const { id } = a as Automation;
        await storeOf(call.context).remove(id);
        return { id };
      },
    },
  );

  const toggle = defineAction<HttpContext, Automation>(
    'automations.switch_automation',
    spec('Encender o apagar automatización', 'Turn automation on or off', { record: 'Automation', input: { enabled: 'boolean' }, risk: 'safe', undone_by: 'automations.switch_automation' }),
    {
      load: loadAutomation,
      handle: async (call, input, record) => {
        const a = record as Automation;
        const on = input['enabled'] === true;
        // Anyone who manages the app stops one; to make it act again as its person is theirs alone.
        if (on && !mine(call, a)) throw new AppError('forbidden');
        if (on !== a.enabled) await storeOf(call.context).turn(a, on, call.context.app.clock.now());
        return { id: a.id, enabled: on };
      },
    },
  );

  /** The waiting run's automation and a container of its own, as the person who is answering. */
  async function answering(call: ActionCall<HttpContext>, run: AutomationRun): Promise<{ readonly a: Automation; readonly ctx: HttpContext }> {
    const a = await storeOf(call.context).find(run.automation_id);
    if (a === null) throw new AppError('not_found');
    return { a, ctx: contextFor(call.context.app, call.context.user as Principal, call.context.execution, run.chain) };
  }

  const review = defineAction<HttpContext, AutomationRun>(
    'automations.review_run',
    spec('Revisar lo que haría', 'Review what it would do', { kind: 'read', record: 'AutomationRun', risk: 'safe', undone_by: 'nothing' }),
    {
      load: loadWaiting,
      handle: async (call, _input, run) => {
        const { a, ctx } = await answering(call, run as AutomationRun);
        const decl = registry.get(a.action)?.declaration;
        const confirms = decl?.risk === 'confirm';
        // `confirm`: the runner's own first step, so the click is bound to exactly this.
        const shown = await act(ctx, a, run as AutomationRun, confirms ? {} : { preview: true });
        if (!shown.ok && shown.error?.code !== 'needs_confirmation') return { error: why(shown), confirms };
        return { preview: shown.preview, confirms, ...(shown.confirmation_id !== undefined ? { confirmation_id: shown.confirmation_id } : {}) };
      },
    },
  );

  const approve = defineAction<HttpContext, AutomationRun>(
    'automations.approve_run',
    spec('Aprobar', 'Approve', { record: 'AutomationRun', input: { confirmation_id: 'string|max:128|sometimes|nullable' }, risk: 'confirm', undone_by: 'irreversible' }),
    {
      load: loadWaiting,
      handle: async (call, input, record) => {
        const store = storeOf(call.context);
        const now = (): Date => call.context.app.clock.now();
        const { a, ctx } = await answering(call, record as AutomationRun);
        const run = await store.claim((record as AutomationRun).id, 'waiting', now());
        // Two clicks: the first one has it.
        if (run === null) throw new AppError('conflict', 'actions.automations.answered');
        const cid = input['confirmation_id'];
        let result: ActionResult;
        try {
          result = await act(ctx, a, run, {
            idempotency_key: `flow_run_${run.id}`,
            ...(registry.get(run.action)?.declaration.risk === 'confirm' ? { confirm: true, ...(typeof cid === 'string' ? { confirmation_id: cid } : {}) } : {}),
          });
        } catch (error) {
          await store.finish(run.id, 'running', 'failed', now(), { code: 'failed' });
          throw error;
        }
        const code = result.error?.code;
        // Nothing ran and it can still be answered: the preview got old, or something is not there now.
        if (code === 'confirmation_invalid' || code === 'unavailable' || code === 'rate_limited') {
          await store.putBack(run.id, 'waiting', now());
          return { status: 'waiting', error: why(result) };
        }
        await store.finish(run.id, 'running', result.ok ? 'done' : 'failed', now(), result.ok ? {} : why(result));
        return result.ok ? { status: 'done' } : { status: 'failed', error: why(result) };
      },
    },
  );

  const decline = defineAction<HttpContext, AutomationRun>(
    'automations.decline_run',
    spec('Rechazar', 'Decline', { record: 'AutomationRun', risk: 'confirm', undone_by: 'irreversible' }),
    {
      load: loadWaiting,
      handle: async (call, _input, run) => {
        if (!(await storeOf(call.context).finish((run as AutomationRun).id, 'waiting', 'declined', call.context.app.clock.now()))) throw new AppError('conflict', 'actions.automations.answered');
        return { status: 'declined' };
      },
    },
  );

  function runView(call: ActionCall<HttpContext>, r: RunView, a: Automation | undefined) {
    if (a === undefined) return [];
    const own = mine(call, a);
    // Why it failed may name their rows: only they read it.
    return [{ id: r.id, automation_id: r.automation_id, name: a.name, status: r.status, code: r.code, message: own ? r.message : null, mine: own, created_at: new Date(r.created_at).toISOString(), finished_at: r.finished_at === null ? null : new Date(r.finished_at).toISOString() }];
  }

  async function emails(ctx: HttpContext, automations: readonly Automation[]): Promise<ReadonlyMap<number, string>> {
    const ids = [...new Set(automations.map((a) => a.created_by))];
    if (ids.length === 0) return new Map();
    const rows = await ctx.container.make(dbTokens.database).select<{ id: number; email: string }>(`SELECT id, email FROM users WHERE id IN (${ids.map(() => '?').join(', ')})`, ids);
    return new Map(rows.map((r) => [Number(r.id), r.email]));
  }

  /** Whether this person makes automations here, and how many runs wait for them: the menu's link. */
  async function access(ctx: HttpContext): Promise<Response> {
    const user = ctx.user;
    const enabled = registry.size > 0 && user !== null && user.via === 'session' && (await manages(asPerson(user), ctx));
    return Response.json({ data: { enabled, waiting: enabled ? await storeOf(ctx).countWaiting(user.id) : 0 } }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const route = (action: RegisteredAction<HttpContext>): ActionRouteHandler => screenAction(action, runnerOptions);

  return {
    name: 'automations',
    register(app) {
      kernelRegistry(app).routes((router) =>
        router.group({ prefix, middleware: [...(options.middleware ?? ['auth'])], name: 'automations.' }, (r) => {
          r.get('/access', access);
          r.get('/', route(list));
          r.post('/', route(create));
          r.put('/:id', route(update));
          r.delete('/:id', route(remove));
          r.post('/:id/switch', route(toggle));
          r.post('/runs/:id/review', route(review));
          r.post('/runs/:id/approve', route(approve));
          r.post('/runs/:id/decline', route(decline));
        }),
      );
    },
    boot(app) {
      app.events.on<PlatformEventEmitted>(PLATFORM_EVENT_EMITTED, onEvent);
      app.events.on<ScheduleTick>(SCHEDULE_TICK, onTick);
      for (const type of inside) app.events.on<unknown>(type, (payload, a) => onInside(type, payload, a));
    },
  };
}

/** An action as the screen offers it. */
function actionView(d: ActionDeclaration, locale: 'es' | 'en') {
  return {
    id: d.id,
    label: d.label[locale],
    description: d.description?.[locale] ?? null,
    /** Each run waits for its person. */
    asks: approves(d),
    credits: d.credits !== 'none',
    fields: [
      ...(d.record !== null ? [{ name: 'id', type: 'id', required: true }] : []),
      ...parseActionFields(d.input)
        .filter((f) => !f.secret)
        .map((f) => {
          const values = f.rules.find((r) => r.startsWith('in:'));
          return { name: f.name, type: f.type, required: f.rules[0] === 'required', ...(values !== undefined ? { values: values.slice(3).split(',') } : {}) };
        }),
    ],
  };
}

