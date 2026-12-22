/**
 * The HTTP side of an app's buyers (docs/buyers.md). Sign-in is SoloBrand's identity exchange
 * (`beginIdentity` / `completeIdentity` of @solobrand/auth, P24-35): an e-mail link or Google, with
 * no password, no OAuth client and nothing kept by SoloBrand. The app keeps the buyer (`buyers`) and
 * its session (`buyer_sessions`, cookie `sb_buyer`), apart from the team's users and sessions.
 *
 *   GET  {prefix}/access/options            → { google, email }: whether sign-in can work here
 *   POST {prefix}/access/email {email,next} → 202: SoloBrand mails the link (never says if the address exists)
 *   GET  {prefix}/access/google?next=       → 302 to Google through SoloBrand
 *   GET  {prefix}/access/callback           → the code redeemed once: session cookie, 302 to next
 *   POST {prefix}/logout                    → 204, the session ends
 *   GET  {prefix}/me                        → the buyer (401 signed out)
 *   PUT  {prefix}/me {name?, phone?}        → the buyer, updated
 *
 * An app's own buyer routes (cart, orders, favourites…) call `requireBuyer(ctx)`. The first sign-in
 * of a new buyer emits `user.registered` to the app's CRM, only when the app turned it on
 * (`events.enabled('user.registered')`, P24-120): off, nothing about the buyer leaves the app.
 */
import { base64UrlEncode, beginIdentity, completeIdentity, oauthBuyersToken, type IdentityProvider, type OAuthBuyers } from '@solobrand/auth';
import { AppError, type Application, type Container, type ServiceProvider } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import { kernelRegistry, respond, type HttpContext } from '@solobrand/http';
import { platformToken, type PlatformClient } from '@solobrand/platform';
import { buyersMessages } from './messages.js';
import { buyerByEmail, buyerById, buyerBySession, buyerView, endBuyerSession, findOrCreateBuyer, normalizeEmail, startBuyerSession, type Buyer, type BuyerRow } from './service.js';

import { BUYER_COOKIE, BUYER_NEXT_COOKIE as NEXT_COOKIE } from '@solobrand/auth';

export { BUYER_COOKIE };
const NEXT_SECONDS = 15 * 60;

export interface BuyersProviderOptions {
  /** Where the routes live (default `/api/buyer`). */
  readonly prefix?: string;
  /** The buyer's page on the site: where sign-in lands by default and where a failure is told (default `/mi-cuenta`). */
  readonly landing?: string;
  /** How long a session lasts (default 30 days). */
  readonly sessionDays?: number;
  /** Named middleware on the routes that send mail or start a sign-in (a per-IP limiter of the app); the callback needs none: its code works once. */
  readonly throttle?: readonly string[];
  /**
   * Who may become a buyer (a B2B store open only by invitation, P24-137), given the normalized
   * (lower-case) address. Asked only for an address
   * that has no buyer yet: an existing buyer (not blocked) always gets in. Refused, the e-mail route
   * still answers 202 but sends nothing (it never tells which addresses exist), and the callback
   * creates nothing and lands on `{landing}?access=closed`. Absent: anyone may (the default).
   */
  readonly admit?: (ctx: HttpContext, email: string) => boolean | Promise<boolean>;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PHONE = /^\+[1-9][0-9]{6,14}$/;
const NEXT = /^\/[A-Za-z0-9/_?=&%.,~-]{0,300}$/;
/** The app's own consent page, whose request is longer than a path of the site (P26-22-F2). */
const OAUTH_NEXT = /^\/auth\/oauth\/(?:authorize|connections)\?[A-Za-z0-9/_?=&%.,~*+:-]{0,2500}$/;

function readCookie(ctx: HttpContext, name: string): string | null {
  for (const part of (ctx.request.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function cookie(ctx: HttpContext, name: string, value: string, maxAge: number, path = '/'): string {
  const secure = ctx.url.protocol === 'https:' ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}${maxAge <= 0 ? '; Expires=Thu, 01 Jan 1970 00:00:00 GMT' : ''}${secure}`;
}

const noStore = (res: Response): Response => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

function goTo(location: string, cookies: readonly string[] = []): Response {
  const res = new Response(null, { status: 302, headers: { Location: location } });
  for (const c of cookies) res.headers.append('Set-Cookie', c);
  return noStore(res);
}

/** Only a path of this site, never another host (`//evil`) nor the panel. */
export function safeNext(raw: unknown, landing: string): string {
  if (typeof raw === 'string' && OAUTH_NEXT.test(raw)) return raw;
  return typeof raw === 'string' && NEXT.test(raw) && !raw.startsWith('//') && !raw.startsWith('/app') && !raw.startsWith('/api') ? raw : landing;
}

/** A write from another site's page is refused (its Origin, or its Referer when there is no Origin). */
function sameOrigin(ctx: HttpContext): void {
  let origin = ctx.request.headers.get('origin');
  if (origin === null) {
    const ref = ctx.request.headers.get('referer');
    try {
      origin = ref === null ? null : new URL(ref).origin;
    } catch {
      origin = null;
    }
  }
  if (origin !== null && origin !== ctx.url.origin) throw new AppError('forbidden', 'buyers.foreign_origin');
}

async function bodyOf(ctx: HttpContext): Promise<Record<string, unknown>> {
  try {
    const v: unknown = await ctx.request.clone().json();
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const dbOf = (ctx: HttpContext): Database => ctx.container.make(dbTokens.database);
const fieldError = (field: string, key: string): AppError => new AppError('validation_failed', key, { errors: { [field]: [key] } });

const CURRENT = Symbol('buyers.current');

/**
 * Requests that act as a buyer without their cookie (a connection's token on the app's MCP), by their
 * container: an action's derived context shares it, its `locals` not.
 */
const assumed = new WeakMap<Container, Buyer | null>();

/** The signed-in buyer, or null (no cookie, an ended session, a blocked buyer). Once per request. */
export async function currentBuyer(ctx: HttpContext): Promise<Buyer | null> {
  const as = assumed.get(ctx.container);
  if (as !== undefined) return as;
  if (ctx.locals.has(CURRENT)) return ctx.locals.get(CURRENT) as Buyer | null;
  const row = await buyerBySession(dbOf(ctx), readCookie(ctx, BUYER_COOKIE), ctx.app.clock.now());
  const buyer = row === null ? null : buyerView(row);
  ctx.locals.set(CURRENT, buyer);
  return buyer;
}

/** The signed-in buyer, or 401 `buyers.signed_out`. Every buyer route of the app starts here. */
export async function requireBuyer(ctx: HttpContext): Promise<Buyer> {
  const buyer = await currentBuyer(ctx);
  if (buyer === null) throw new AppError('unauthenticated', 'buyers.signed_out');
  return buyer;
}

/** Whether SoloBrand's identity services are linked to this app (cached a few minutes per isolate). */
let linked: { at: number; ttl: number; ok: boolean } | null = null;

/** Tests only. */
export function forgetLinkedIdentity(): void {
  linked = null;
}

async function identityLinked(platform: PlatformClient): Promise<boolean> {
  const now = Date.now();
  if (linked !== null && now - linked.at < linked.ttl) return linked.ok;
  try {
    const r = await platform.services.call<{ services?: unknown }>('services.linked', {});
    const list: unknown[] = r.ok && Array.isArray(r.value.services) ? r.value.services : [];
    linked = { at: now, ttl: r.ok ? 300_000 : 60_000, ok: list.includes('identity.login') && list.includes('identity.verify') };
  } catch {
    linked = { at: now, ttl: 60_000, ok: false };
  }
  return linked.ok;
}

type EventsWithSwitch = PlatformClient['events'] & { enabled?: (type: string) => boolean };

/** `user.registered` to the app's CRM, only when the app turned it on (P24-120). */
async function announce(app: Application, platform: PlatformClient, row: BuyerRow, provider: IdentityProvider): Promise<void> {
  const events = platform.events as EventsWithSwitch;
  if (typeof events.enabled !== 'function' || !events.enabled('user.registered')) return;
  try {
    await events.emit({
      type: 'user.registered',
      id: `user.registered:${row.id}`,
      contact: { email: row.email, ...(row.name ? { name: row.name } : {}) },
      data: { provider, user_id: Number(row.id) },
    });
  } catch (error) {
    app.logger.warn('buyers.announce_failed', { error: error instanceof Error ? error.message : 'unknown' });
  }
}

export function buyersProvider(options: BuyersProviderOptions = {}): ServiceProvider {
  const prefix = options.prefix ?? '/api/buyer';
  const landing = options.landing ?? '/mi-cuenta';
  const days = options.sessionDays ?? 30;
  const throttle = options.throttle ?? [];
  const accessPath = `${prefix}/access`;
  const admit = options.admit;
  /** True when this address may sign in: it already has a buyer, or the app's `admit` says yes. */
  const admitted = async (ctx: HttpContext, raw: string): Promise<boolean> => {
    if (admit === undefined) return true;
    const email = normalizeEmail(raw);
    if ((await buyerByEmail(dbOf(ctx), email)) !== null) return true;
    try {
      return (await admit(ctx, email)) === true;
    } catch (error) {
      ctx.app.logger.error('buyers.admit_failed', { error: error instanceof Error ? error.message : 'unknown' });
      return false;
    }
  };
  /** The mailed link: the cookies that recognise this browser when it comes back. Not admitted: nothing is sent, and it looks the same. */
  const sendLink = async (ctx: HttpContext, email: string, next: string): Promise<readonly string[]> => {
    if (!(await admitted(ctx, email))) return [];
    const begun = await beginIdentity(ctx.container.make(platformToken), { provider: 'email', email, returnTo: `${ctx.url.origin}${accessPath}/callback` });
    if (!begun.ok) {
      ctx.app.logger.warn('buyers.email_unavailable', { messageKey: begun.error.messageKey });
      throw new AppError('unavailable', 'buyers.unavailable');
    }
    return [begun.value.setCookie, cookie(ctx, NEXT_COOKIE, next, NEXT_SECONDS, accessPath)];
  };
  const signOut = async (ctx: HttpContext): Promise<string> => {
    const token = readCookie(ctx, BUYER_COOKIE);
    if (token !== null) await endBuyerSession(dbOf(ctx), token);
    return cookie(ctx, BUYER_COOKIE, '', 0);
  };
  const alive = async (ctx: HttpContext, id: number): Promise<Buyer | null> => {
    const row = await buyerById(dbOf(ctx), id);
    return row === null || (row.blocked_at !== null && row.blocked_at !== undefined) ? null : buyerView(row);
  };
  /** The buyers as the app's OAuth server needs them: the same accounts, sessions, `admit` and mail. */
  const oauthBuyers: OAuthBuyers = {
    current: currentBuyer,
    find: alive,
    async assume(ctx, id) {
      const buyer = id === null ? null : await alive(ctx, id);
      assumed.set(ctx.container, buyer);
      return buyer;
    },
    async csrf(ctx) {
      const session = readCookie(ctx, BUYER_COOKIE);
      if (session === null || (await currentBuyer(ctx)) === null) return null;
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(session), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      return base64UrlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('solobrand.buyers.csrf.v1'))));
    },
    async ways(ctx) {
      const on = ctx.container.has(platformToken) && (await identityLinked(ctx.container.make(platformToken)));
      return { google: on, email: on };
    },
    googleUrl: (next) => `${accessPath}/google?next=${encodeURIComponent(next)}`,
    async sendLink(ctx, raw, next) {
      const email = normalizeEmail(raw);
      if (!EMAIL.test(email) || email.length > 255) return null;
      return sendLink(ctx, email, safeNext(next, landing)).catch(() => null);
    },
    signOut,
  };
  const fail = (ctx: HttpContext, why: string, next: string): Response =>
    goTo(`${landing}?access=${why}${next === landing ? '' : `&next=${encodeURIComponent(next)}`}`, [cookie(ctx, NEXT_COOKIE, '', 0, accessPath)]);

  return {
    name: 'buyers',
    register(app: Application) {
      app.i18n.add('en', buyersMessages.en);
      app.i18n.add('es', buyersMessages.es);
      app.instance(oauthBuyersToken, oauthBuyers);

      // `middleware: ['buyer']`: a route only a signed-in buyer reaches (401 `buyers.signed_out`
      // otherwise). `sb verify --strict` counts it as signed in, like `auth` (P24-180).
      kernelRegistry(app).middleware('buyer', async (ctx, next) => {
        await requireBuyer(ctx);
        return next();
      });

      kernelRegistry(app).routes((r) =>
        r.group({ prefix, name: 'buyers.' }, (g) => {
          g.get('/access/options', async (ctx) => {
            const on = await identityLinked(ctx.container.make(platformToken));
            return noStore(respond({ google: on, email: on }));
          }).name('access.options');

          g.post('/access/email', async (ctx) => {
            sameOrigin(ctx);
            const body = await bodyOf(ctx);
            const email = typeof body['email'] === 'string' ? normalizeEmail(body['email']) : '';
            if (!EMAIL.test(email) || email.length > 255) throw fieldError('email', 'buyers.email_invalid');
            const next = safeNext(body['next'], landing);
            // Not admitted: the same 202, nothing sent (never says which addresses exist).
            const res = noStore(respond({ sent: true }, 202));
            for (const line of await sendLink(ctx, email, next)) res.headers.append('Set-Cookie', line);
            return res;
          }).name('access.email').middleware(...throttle);

          g.get('/access/google', async (ctx) => {
            const next = safeNext(ctx.query.get('next'), landing);
            const begun = await beginIdentity(ctx.container.make(platformToken), { provider: 'google', returnTo: `${ctx.url.origin}${accessPath}/callback` }).catch(() => null);
            if (begun === null || !begun.ok || begun.value.redirectTo === null || !begun.value.redirectTo.startsWith('https://')) {
              ctx.app.logger.warn('buyers.google_unavailable', {});
              return fail(ctx, 'unavailable', next);
            }
            return goTo(begun.value.redirectTo, [begun.value.setCookie, cookie(ctx, NEXT_COOKIE, next, NEXT_SECONDS, accessPath)]);
          }).name('access.google').middleware(...throttle);

          g.get('/access/callback', async (ctx) => {
            const next = safeNext(readCookie(ctx, NEXT_COOKIE), landing);
            const platform = ctx.container.make(platformToken);
            const done = await completeIdentity(platform, ctx.request).catch(() => null);
            if (done === null || !done.ok) {
              const key = done?.ok === false ? done.error.messageKey : '';
              return fail(ctx, key.endsWith('.cancelled') ? 'cancelled' : key.endsWith('.email_not_verified') ? 'unverified' : 'failed', next);
            }
            const { identity, clearCookie } = done.value;
            if (!identity.emailVerified) return fail(ctx, 'unverified', next);
            const db = dbOf(ctx);
            const now = ctx.app.clock.now();
            if (!(await admitted(ctx, identity.email))) return fail(ctx, 'closed', next);
            const { row, created } = await findOrCreateBuyer(db, identity.email, identity.name, now.toISOString());
            if (row.blocked_at !== null && row.blocked_at !== undefined) return fail(ctx, 'blocked', next);
            const token = await startBuyerSession(db, Number(row.id), now, days);
            if (created) await announce(app, platform, row, identity.provider);
            return goTo(next, [clearCookie, cookie(ctx, NEXT_COOKIE, '', 0, accessPath), cookie(ctx, BUYER_COOKIE, token, days * 86_400)]);
          }).name('access.callback');

          g.post('/logout', async (ctx) => {
            sameOrigin(ctx);
            const res = new Response(null, { status: 204 });
            res.headers.append('Set-Cookie', await signOut(ctx));
            return noStore(res);
          }).name('logout');

          g.get('/me', async (ctx) => noStore(respond(await requireBuyer(ctx)))).name('me');

          g.put('/me', async (ctx) => {
            sameOrigin(ctx);
            const buyer = await requireBuyer(ctx);
            const body = await bodyOf(ctx);
            const sets: string[] = [];
            const params: (string | number | null)[] = [];
            if (body['name'] !== undefined) {
              const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
              if (name === '' || name.length > 120) throw fieldError('name', 'buyers.name_invalid');
              sets.push('name = ?');
              params.push(name);
            }
            if (body['phone'] !== undefined) {
              const phone = body['phone'] === null || body['phone'] === '' ? null : typeof body['phone'] === 'string' ? body['phone'].trim() : '';
              if (phone !== null && !PHONE.test(phone)) throw fieldError('phone', 'buyers.phone_invalid');
              sets.push('phone = ?');
              params.push(phone);
            }
            const db = dbOf(ctx);
            if (sets.length > 0) await db.execute(`update buyers set ${sets.join(', ')}, updated_at = ? where id = ?`, [...params, ctx.app.clock.now().toISOString(), buyer.id]);
            const row = await db.first<BuyerRow>('select id, email, name, phone, blocked_at, created_at from buyers where id = ? limit 1', [buyer.id]);
            return noStore(respond(row === null ? null : buyerView(row)));
          }).name('me.update');
        }),
      );
    },
  };
}
