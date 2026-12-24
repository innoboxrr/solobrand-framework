import type { Application, Clock, Config, ConfigSection, Container, EventBus, Locale, Logger, ServiceProvider, Translator } from './contracts.js';
import { ServiceContainer } from './container.js';
import { ConfigRepository } from './config.js';
import { AppError, internalError } from './errors.js';
import { Events, describeError } from './events.js';
import { createTranslator } from './i18n.js';
import { systemClock } from './clock.js';
import { createLogger } from './logger.js';
import { coreMessages } from './messages.js';
import { tokens } from './tokens.js';

export interface CreateApplicationOptions {
  env: Readonly<Record<string, unknown>>;
  providers?: readonly ServiceProvider[];
  config?: Readonly<Record<string, unknown>>;
  locale?: Locale;
  /** Config sections validated at boot (providers can add more with `registerConfig`). */
  sections?: readonly ConfigSection[];
  /** Extra messages per locale, added on top of core's. */
  messages?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  clock?: Clock;
  logger?: Logger;
}

type Phase = 'idle' | 'registering' | 'booting' | 'booted';

class App extends ServiceContainer implements Application {
  readonly env: Readonly<Record<string, unknown>>;
  readonly config: ConfigRepository;
  readonly events: EventBus;
  readonly i18n: Translator;
  readonly clock: Clock;
  readonly logger: Logger;

  private readonly providers: ServiceProvider[] = [];
  private readonly registered = new Set<ServiceProvider>();
  private readonly bootedProviders = new Set<ServiceProvider>();
  private phase: Phase = 'idle';
  private booting: Promise<void> | undefined;

  constructor(options: CreateApplicationOptions) {
    super();
    this.env = Object.freeze({ ...options.env });
    this.clock = options.clock ?? systemClock;
    this.logger = options.logger ?? createLogger({ clock: this.clock });
    this.config = new ConfigRepository(options.config ?? {}, this.env);
    for (const section of options.sections ?? []) this.config.define(section);
    const i18n = createTranslator(options.locale ?? 'en', coreMessages);
    for (const [locale, messages] of Object.entries(options.messages ?? {})) i18n.add(locale, messages);
    this.i18n = i18n;
    this.events = new Events(() => this, () => this.logger);

    this.instance(tokens.app, this);
    this.instance<Config>(tokens.config, this.config);
    this.instance(tokens.events, this.events);
    this.instance(tokens.i18n, this.i18n);
    this.instance(tokens.clock, this.clock);
    this.instance(tokens.logger, this.logger);

    for (const provider of options.providers ?? []) this.register(provider);
  }

  get booted(): boolean {
    return this.phase === 'booted';
  }

  register(provider: ServiceProvider): void {
    if (this.phase === 'booted') {
      throw new AppError('invalid_state', 'errors.app.registered_after_boot', { params: { provider: provider.name } });
    }
    // Like Laravel: registering the same provider (or one with the same name) twice is a no-op.
    if (this.providers.some((p) => p === provider || p.name === provider.name)) return;
    this.providers.push(provider);
  }

  /**
   * Registers and boots every provider once; concurrent calls share one run. A failed
   * boot is not final (AUD-35): a binding or a fetch may fail transiently, so the next
   * call retries, resuming where it stopped. A provider whose register (or boot) already
   * succeeded is not run again, so no binding or listener is ever doubled; the one that
   * failed, and everything after it, runs again.
   */
  boot(): Promise<void> {
    this.booting ??= this.run().catch((error: unknown) => {
      this.booting = undefined;
      this.phase = 'idle';
      throw error;
    });
    return this.booting;
  }

  private async run(): Promise<void> {
    // Register phase: every provider binds. Providers may register more providers
    // here; they are picked up by the same loop.
    this.phase = 'registering';
    for (let i = 0; i < this.providers.length; i++) await this.registerOne(this.providers[i] as ServiceProvider);

    // Configuration is validated once, before anything gets to use it.
    this.config.validate();

    // Boot phase, in registration order. A provider registered while booting is
    // registered and booted at the end of the list.
    this.phase = 'booting';
    for (let i = 0; i < this.providers.length; i++) {
      const provider = this.providers[i] as ServiceProvider;
      await this.registerOne(provider);
      if (this.bootedProviders.has(provider)) continue;
      if (provider.boot) await this.step(provider, 'boot', () => provider.boot?.(this));
      this.bootedProviders.add(provider);
    }
    this.phase = 'booted';
  }

  private async registerOne(provider: ServiceProvider): Promise<void> {
    if (this.registered.has(provider)) return;
    // Marked only once it succeeded: a register that threw runs again on the next boot.
    await this.step(provider, 'register', () => provider.register(this));
    this.registered.add(provider);
  }

  private async step(provider: ServiceProvider, phase: 'register' | 'boot', fn: () => void | Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      this.logger.error('app.boot_failed', { provider: provider.name, phase, error: describeError(error) });
      throw error;
    }
  }
}

/** Creates the application: container, config, events, i18n, clock and logger bound under `tokens`. */
export function createApplication(options: CreateApplicationOptions): Application {
  return new App(options);
}

/** A view of an application → the application itself. */
const viewed = new WeakMap<Application, Application>();

/**
 * The application as seen from inside one request (or one run of something): the same one, but what it
 * makes comes from `container`, and what is told through its `events` hands listeners this same view.
 * So a request-scoped binding is one for the whole request, whoever asks: a route (`ctx.container`), a
 * service holding `ctx.app`, or a listener. Binding on it still binds on the application, and `scope()`
 * is still a new scope of the application, not of the request.
 */
export function applicationIn(app: Application, container: Container): Application {
  const root = viewed.get(app) ?? app;
  const events: EventBus = {
    on: (event, listener) => root.events.on(event, listener),
    emit: (event, payload) => (root.events as { emit(event: string, payload: unknown, as: Application): Promise<void> }).emit(event, payload, view),
  };
  const view = Object.create(root, {
    make: { value: container.make.bind(container) },
    has: { value: container.has.bind(container) },
    scope: { value: () => root.scope() },
    events: { value: events, enumerable: true },
  }) as Application;
  viewed.set(view, root);
  return view;
}

/**
 * Declares config sections from a provider's `register()` (or any time before
 * boot). After boot the section is validated immediately.
 */
export function registerConfig(app: Application, ...sections: readonly ConfigSection[]): void {
  const config: Config = app.config;
  if (!(config instanceof ConfigRepository)) {
    throw internalError('errors.config.unsupported', {}, 'registerConfig needs an application made by createApplication.');
  }
  for (const section of sections) config.define(section);
}
