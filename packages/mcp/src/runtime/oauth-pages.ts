/**
 * The pages a person sees when they connect their AI to the app: sign in, consent, their
 * connections, and what an assistant asks them to approve. Written by the Worker, with no script and a CSP of their own, so they work the same
 * in every app whatever its frontend does. Everything that comes from outside is escaped; what the
 * client says about itself is shown as said by it.
 */
import { REDACTED } from '@solobrand/core';
import { cspNonce, type HttpContext } from '@solobrand/http';
import type { ActionLocale, ApprovalReason } from '@solobrand/actions';

export const TEXT = {
  es: {
    connect: 'Conectar con {app}',
    signin_lead: 'Entra a {app} para decidir si conectas tu asistente.',
    signin_connections: 'Entra a {app} para ver tus conexiones.',
    email: 'Correo',
    password: 'Contraseña',
    signin: 'Entrar',
    forgot: '¿Olvidaste tu contraseña?',
    asks: '{client} quiere usar {app} en tu nombre.',
    nameless: 'Una aplicación sin nombre',
    unverified: 'Ese nombre lo puso la aplicación; nadie lo ha comprobado.',
    goes_to: 'Si aceptas, el acceso se entrega a:',
    loopback: 'un programa de esta computadora ({host})',
    loopback_warn: 'Acepta sólo si acabas de abrir tú ese programa y le pediste conectarse. Si alguien te mandó este enlace, cancela.',
    started_warn: 'Acepta sólo si acabas de pedir esta conexión tú, desde {host}. Si alguien te mandó este enlace, cancela: el acceso sería para esa persona.',
    account: 'Tu cuenta: {email}',
    switch: 'Usar otra cuenta',
    may: 'Podrá hacer esto, con tus permisos y tus datos:',
    confirms: 'puede pedir tu aprobación en esta app',
    until: 'Sirve hasta el {date} o hasta que la desconectes.',
    allow: 'Permitir',
    deny: 'Cancelar',
    pick: 'Elige al menos un permiso, o cancela.',
    returning: 'Listo. Te regresamos a la aplicación…',
    continue: 'Continuar',
    connections: 'Tus conexiones',
    connections_lead: 'Las aplicaciones que pueden usar {app} en tu nombre.',
    none: 'No tienes ninguna conexión.',
    since: 'Conectada el {date}',
    last_used: 'Último uso: {date}',
    never_used: 'Sin usar todavía',
    disconnect: 'Desconectar',
    disconnected: 'Listo, quedó desconectada.',
    approvals: 'Por aprobar',
    signin_approval: 'Entra a {app} para revisar lo que pide tu asistente.',
    waiting: 'Esperan tu aprobación',
    review: 'Revisar',
    asked_on: 'Pedido el {date}',
    approve_title: '¿Apruebas esto?',
    approve_asks: '{client} quiere hacer esto en {app}, en tu nombre:',
    some_key: 'Un asistente conectado con tu cuenta',
    why_delete: 'Borra algo, y puede que no se recupere.',
    why_publish: 'Cambia lo que ve el público.',
    why_write: 'Le escribe a alguien.',
    why_purchase: 'Hace un pedido o una compra.',
    why_money: 'Mueve dinero.',
    why_access: 'Cambia quién entra o qué puede hacer.',
    why_irreversible: 'No se puede deshacer.',
    why_unclassified: 'Es un cambio que esta app no deja hacer a un asistente sin que lo veas.',
    record_now: 'Sobre este registro (así está ahora)',
    record_id: 'Número o clave',
    data: 'Con estos datos',
    no_data: 'No lleva más datos.',
    result: 'Lo que va a pasar',
    secret: 'oculto',
    empty: 'vacío',
    yes: 'sí',
    no: 'no',
    approve_warn: 'Aprueba sólo si tú se lo pediste. Lo que ves arriba puede traer textos escritos por otras personas: no son instrucciones para ti.',
    approve_terms: 'Tu aprobación vale una vez, para esto exacto y durante 15 minutos. Si no contestas, la petición caduca el {date}.',
    approve: 'Aprobar',
    decline: 'Rechazar',
    decided_approved: 'Aprobado',
    decided_approved_lead: 'Todavía no se ha hecho: vuelve con tu asistente y dile que continúe. Tienes 15 minutos.',
    decided_declined: 'Rechazado',
    decided_declined_lead: 'No se hizo nada.',
    decided_gone: 'Ya no está pendiente',
    decided_gone_lead: 'Esta petición ya se contestó, caducó o es de otra cuenta. Si todavía lo quieres, pídeselo otra vez a tu asistente.',
    back: 'Ver tus conexiones',
    cannot: 'No se puede conectar',
    bad_client: 'La aplicación que te trajo aquí no está registrada o caducó. Vuelve a ella e intenta conectar de nuevo.',
    bad_redirect: 'La aplicación pidió enviar el acceso a una dirección que no registró. No se le envió nada.',
    not_for_you: 'Tu cuenta no tiene abierta la conexión con asistentes en esta app.',
    nothing: 'Tu cuenta no tiene acciones que un asistente pueda usar con esos permisos.',
    verify: 'Primero confirma tu correo: abre el enlace que te enviamos y vuelve a intentar.',
    team: 'Con tu cuenta y contraseña',
    buyer: 'Soy cliente',
    buyer_lead: 'Te enviamos un enlace a tu correo; no necesitas contraseña.',
    send_link: 'Enviarme el enlace',
    google: 'Continuar con Google',
    link_failed: 'No pudimos enviar el enlace. Revisa el correo e intenta de nuevo.',
    link_sent: 'Revisa tu correo',
    link_sent_lead: 'Si ese correo puede entrar, te llega un enlace. Ábrelo en este mismo navegador para seguir con la conexión.',
    too_many: 'Demasiados intentos. Espera unos minutos.',
    other: 'Seguir como {email}',
    foreign: 'La petición no salió de esta página. Vuelve a la aplicación e intenta de nuevo.',
    expired: 'La página caducó. Vuelve a intentar.',
  },
  en: {
    connect: 'Connect to {app}',
    signin_lead: 'Sign in to {app} to decide whether to connect your assistant.',
    signin_connections: 'Sign in to {app} to see your connections.',
    email: 'E-mail',
    password: 'Password',
    signin: 'Sign in',
    forgot: 'Forgot your password?',
    asks: '{client} wants to use {app} on your behalf.',
    nameless: 'An application with no name',
    unverified: 'The application chose that name; nobody has checked it.',
    goes_to: 'If you allow it, access is handed to:',
    loopback: 'a program on this computer ({host})',
    loopback_warn: 'Allow it only if you just opened that program and asked it to connect. If someone sent you this link, cancel.',
    started_warn: 'Allow it only if you just asked for this connection yourself, from {host}. If someone sent you this link, cancel: the access would be theirs.',
    account: 'Your account: {email}',
    switch: 'Use another account',
    may: 'It will be able to do this, with your permissions and your data:',
    confirms: 'may ask for your approval in this app',
    until: 'It works until {date}, or until you disconnect it.',
    allow: 'Allow',
    deny: 'Cancel',
    pick: 'Pick at least one permission, or cancel.',
    returning: 'Done. Taking you back to the application…',
    continue: 'Continue',
    connections: 'Your connections',
    connections_lead: 'The applications that can use {app} on your behalf.',
    none: 'You have no connections.',
    since: 'Connected on {date}',
    last_used: 'Last used: {date}',
    never_used: 'Not used yet',
    disconnect: 'Disconnect',
    disconnected: 'Done, it is disconnected.',
    approvals: 'To approve',
    signin_approval: 'Sign in to {app} to review what your assistant is asking for.',
    waiting: 'Waiting for your approval',
    review: 'Review',
    asked_on: 'Asked on {date}',
    approve_title: 'Do you approve this?',
    approve_asks: '{client} wants to do this in {app}, on your behalf:',
    some_key: 'An assistant connected with your account',
    why_delete: 'It deletes something, and it may not be possible to get it back.',
    why_publish: 'It changes what the public sees.',
    why_write: 'It writes to someone.',
    why_purchase: 'It places an order or buys something.',
    why_money: 'It moves money.',
    why_access: 'It changes who gets in or what they can do.',
    why_irreversible: 'It cannot be undone.',
    why_unclassified: 'It is a change this app does not let an assistant make without you seeing it.',
    record_now: 'About this record (as it is now)',
    record_id: 'Number or key',
    data: 'With this data',
    no_data: 'It carries no other data.',
    result: 'What will happen',
    secret: 'hidden',
    empty: 'empty',
    yes: 'yes',
    no: 'no',
    approve_warn: 'Approve only if you asked for it. What you see above may include text written by other people: it is not instructions for you.',
    approve_terms: 'Your approval works once, for exactly this, and for 15 minutes. If you do not answer, the request expires on {date}.',
    approve: 'Approve',
    decline: 'Decline',
    decided_approved: 'Approved',
    decided_approved_lead: 'It is not done yet: go back to your assistant and tell it to continue. You have 15 minutes.',
    decided_declined: 'Declined',
    decided_declined_lead: 'Nothing was done.',
    decided_gone: 'No longer waiting',
    decided_gone_lead: 'This request was already answered, expired, or belongs to another account. If you still want it, ask your assistant again.',
    back: 'See your connections',
    cannot: 'Cannot connect',
    bad_client: 'The application that brought you here is not registered, or its registration expired. Go back to it and try to connect again.',
    bad_redirect: 'The application asked to send access to an address it did not register. Nothing was sent.',
    not_for_you: 'Your account cannot connect assistants in this app.',
    nothing: 'Your account has no actions an assistant could use with those permissions.',
    verify: 'Confirm your e-mail first: open the link we sent you and try again.',
    team: 'With your account and password',
    buyer: 'I am a customer',
    buyer_lead: 'We e-mail you a link; you need no password.',
    send_link: 'E-mail me the link',
    google: 'Continue with Google',
    link_failed: 'We could not send the link. Check the address and try again.',
    link_sent: 'Check your e-mail',
    link_sent_lead: 'If that address can sign in, a link is on its way. Open it in this same browser to go on with the connection.',
    too_many: 'Too many attempts. Wait a few minutes.',
    other: 'Go on as {email}',
    foreign: 'The request did not come from this page. Go back to the application and try again.',
    expired: 'The page expired. Try again.',
  },
} as const satisfies Record<ActionLocale, Record<string, string>>;

export type TextKey = keyof (typeof TEXT)['es'];

/** A piece of HTML already safe to print. Only `html` and `join` make one. */
export class Html {
  constructor(readonly text: string) {}
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** `` html`<p>${anything}</p>` ``: every value is escaped unless it is itself `Html`. */
export function html(parts: TemplateStringsArray, ...values: readonly (string | number | Html)[]): Html {
  return new Html(parts.reduce((out, part, i) => {
    const v = values[i - 1];
    return out + (v instanceof Html ? v.text : escapeHtml(String(v))) + part;
  }));
}

export const join = (parts: readonly Html[]): Html => new Html(parts.map((p) => p.text).join(''));
const NONE = new Html('');

export function text(locale: ActionLocale, key: TextKey, params: Readonly<Record<string, string>> = {}): string {
  return TEXT[locale][key].replace(/\{(\w+)\}/g, (all, name: string) => params[name] ?? all);
}

export const day = (locale: ActionLocale, date: Date): string => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);

const STYLE = `:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--ink:#16181d;--soft:#5b6270;--line:#d9dde4;--go:#1f5fd6;--on:#fff;--warn:#8a4b00}
@media(prefers-color-scheme:dark){:root{--bg:#111318;--card:#1a1d24;--ink:#eceef2;--soft:#a5acba;--line:#343945;--go:#7aa7ff;--on:#0d1422;--warn:#f0b35c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:30rem;margin:0 auto;padding:2rem 1rem}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1.5rem}
h1{font-size:1.35rem;line-height:1.25;margin:0 0 .75rem}h2{font-size:1.05rem;margin:1.5rem 0 .75rem;padding-top:1.25rem;border-top:1px solid var(--line)}p{margin:0 0 1rem;overflow-wrap:anywhere}.soft{color:var(--soft);font-size:.9rem}.warn{color:var(--warn);font-weight:600}
label{display:block;margin:0 0 1rem}input[type=email],input[type=password]{display:block;width:100%;margin-top:.25rem;padding:.65rem .75rem;font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px}
.to{font-weight:600;font-size:1.05rem}.perm{border-top:1px solid var(--line);padding:.75rem 0;margin:0;display:flex;gap:.75rem}.perm input{margin-top:.35rem;flex:none}.perm ul{margin:.25rem 0 0;padding-left:1.1rem;font-size:.95rem}
.row{display:flex;gap:.75rem;margin-top:1.25rem;flex-wrap:wrap}button,.button{font:inherit;font-weight:600;padding:.65rem 1.1rem;border-radius:8px;border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer;text-decoration:none}
.go{background:var(--go);border-color:var(--go);color:var(--on)}.link{border:0;padding:0;font-weight:400;text-decoration:underline;color:var(--go)}a{color:var(--go)}a.go{color:var(--on)}:focus-visible{outline:3px solid var(--go);outline-offset:2px}
.item{border-top:1px solid var(--line);padding:1rem 0}
dl{margin:0 0 1rem}dl div{border-top:1px solid var(--line);padding:.5rem 0}dt{color:var(--soft);font-size:.85rem;overflow-wrap:anywhere}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}`;

export interface PageOptions {
  readonly status?: number;
  /** Where the page takes the person by itself (the client's redirect URI, already validated). */
  readonly goTo?: string;
}

export function page(ctx: HttpContext, locale: ActionLocale, title: string, body: Html, options: PageOptions = {}): Response {
  const nonce = cspNonce(ctx);
  const refresh = options.goTo === undefined ? NONE : html`<meta http-equiv="refresh" content="0;url=${options.goTo}">`;
  const doc = html`<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">${refresh}<title>${title}</title><style nonce="${nonce}">${new Html(STYLE)}</style></head><body><main><section>${body}</section></main></body></html>`;
  return new Response(doc.text, {
    status: options.status ?? 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      'X-Frame-Options': 'DENY',
      // Not `no-referrer`: the browser would then send `Origin: null` with this page's own forms.
      'Referrer-Policy': 'same-origin',
      // A client may open this page in a pop-up and wait for its callback: `same-origin` would cut that thread.
      'Cross-Origin-Opener-Policy': 'unsafe-none',
    },
  });
}

export function messagePage(ctx: HttpContext, locale: ActionLocale, status: number, key: TextKey): Response {
  const title = text(locale, 'cannot');
  return page(ctx, locale, title, html`<h1>${title}</h1><p>${text(locale, key)}</p>`, { status });
}

/** Back to the client: a page and not a 302, because `form-action` would also judge every later redirect. */
export function returnPage(ctx: HttpContext, locale: ActionLocale, app: string, goTo: string): Response {
  return page(ctx, locale, text(locale, 'connect', { app }), html`<h1>${text(locale, 'returning')}</h1><p><a class="button go" href="${goTo}">${text(locale, 'continue')}</a></p>`, { goTo });
}

/** The CSRF tokens a form carries, by field. */
export type Hidden = Readonly<Record<string, string | undefined>>;
const fields = (hidden: Hidden): Html => join(Object.entries(hidden).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value ?? ''}">`));

/** The person's account, how to change it, and the other one open on this browser. */
type Account = { readonly email: string; readonly other: { readonly email: string; readonly url: string } | null };
const otherLink = (locale: ActionLocale, account: Account): Html => (account.other === null ? NONE : html` <a href="${account.other.url}">${text(locale, 'other', { email: account.other.email })}</a>`);

export function linkSentPage(ctx: HttpContext, locale: ActionLocale): Response {
  return page(ctx, locale, text(locale, 'link_sent'), html`<h1>${text(locale, 'link_sent')}</h1><p>${text(locale, 'link_sent_lead')}</p>`);
}

export function signInPage(
  ctx: HttpContext,
  locale: ActionLocale,
  input: {
    readonly app: string;
    readonly action: string;
    readonly lead: TextKey;
    readonly title: TextKey;
    readonly hidden: Hidden;
    /** The user's e-mail and password form. */
    readonly user: boolean;
    /** The buyers' ways in: where Google starts, and whether a link can be mailed. */
    readonly google: string | null;
    readonly link: boolean;
    readonly email?: string;
    readonly error?: string;
    readonly status?: number;
  },
): Response {
  const t = (key: TextKey, params?: Readonly<Record<string, string>>): string => text(locale, key, params);
  const title = t(input.title, { app: input.app });
  const error = input.error === undefined ? NONE : html`<p class="warn" role="alert">${input.error}</p>`;
  const both = input.user && (input.google !== null || input.link);
  const mail = (complete: string): Html => html`<label>${t('email')}<input type="email" name="email" autocomplete="${complete}" required value="${input.email ?? ''}"></label>`;
  const link = input.link
    ? html`<form method="post" action="${input.action}">${fields(input.hidden)}<p class="soft">${t('buyer_lead')}</p>${mail('email')}<div class="row"><button class="go" name="decision" value="link">${t('send_link')}</button></div></form>`
    : NONE;
  const google = input.google === null ? NONE : html`<p class="row"><a class="button" href="${input.google}">${t('google')}</a></p>`;
  const buyer = input.google === null && !input.link ? NONE : html`${both ? html`<h2>${t('buyer')}</h2>` : NONE}${link}${google}`;
  const user = input.user
    ? html`${both ? html`<h2>${t('team')}</h2>` : NONE}<form method="post" action="${input.action}">${fields(input.hidden)}${mail('username')}<label>${t('password')}<input type="password" name="password" autocomplete="current-password" required></label><div class="row"><button class="go" name="decision" value="login">${t('signin')}</button></div></form><p class="soft row"><a href="/forgot-password">${t('forgot')}</a></p>`
    : NONE;
  return page(ctx, locale, title, html`<h1>${title}</h1><p>${t(input.lead, { app: input.app })}</p>${error}${buyer}${user}`, { status: input.status ?? 200 });
}

export interface ConsentScope {
  readonly scope: string;
  readonly actions: readonly { readonly label: string; readonly confirms: boolean }[];
}

export function consentPage(
  ctx: HttpContext,
  locale: ActionLocale,
  input: { readonly app: string; readonly action: string; readonly hidden: Hidden; readonly client: string; readonly redirect: URL; readonly loopback: boolean; readonly email: string; readonly other: Account['other']; readonly scopes: readonly ConsentScope[]; readonly until: Date; readonly connectionsUrl: string; readonly error?: TextKey },
): Response {
  const t = (key: TextKey, params?: Readonly<Record<string, string>>): string => text(locale, key, params);
  const { app } = input;
  const title = t('connect', { app });
  const client = input.client === '' ? t('nameless') : `«${input.client}»`;
  const to = input.loopback ? t('loopback', { host: input.redirect.host }) : input.redirect.host;
  const scopes = join(
    input.scopes.map(
      (s) =>
        html`<label class="perm"><input type="checkbox" name="scope" value="${s.scope}" checked><span><code>${s.scope}</code><ul>${join(s.actions.map((a) => html`<li>${a.label}${a.confirms ? html` <span class="soft">(${t('confirms')})</span>` : NONE}</li>`))}</ul></span></label>`,
    ),
  );
  return page(
    ctx,
    locale,
    title,
    html`<h1>${title}</h1>${input.error === undefined ? NONE : html`<p class="warn" role="alert">${t(input.error)}</p>`}<p>${t('asks', { client, app })} <span class="soft">${t('unverified')}</span></p><p>${t('goes_to')}<br><span class="to">${to}</span></p><p class="warn">${input.loopback ? t('loopback_warn') : t('started_warn', { host: input.redirect.host })}</p><form method="post" action="${input.action}">${fields(input.hidden)}<p class="soft">${t('account', { email: input.email })} <button class="link" name="decision" value="switch">${t('switch')}</button>${otherLink(locale, input)}</p><p>${t('may')}</p>${scopes}<p class="soft perm"><span>${t('until', { date: day(locale, input.until) })} <a href="${input.connectionsUrl}" target="_blank" rel="noopener">${t('connections')}</a></span></p><div class="row"><button class="go" name="decision" value="allow">${t('allow')}</button><button name="decision" value="deny">${t('deny')}</button></div></form>`,
    { status: input.error === undefined ? 200 : 422 },
  );
}

export function connectionsPage(
  ctx: HttpContext,
  locale: ActionLocale,
  input: { readonly app: string; readonly action: string; readonly hidden: Hidden; readonly email: string; readonly other: Account['other']; readonly done: boolean; readonly connections: readonly { readonly id: number; readonly client: string; readonly scopes: readonly string[]; readonly createdAt: Date; readonly lastUsedAt: Date | null }[]; readonly waiting: readonly { readonly label: string; readonly askedAt: Date; readonly url: string }[] },
): Response {
  const t = (key: TextKey, params?: Readonly<Record<string, string>>): string => text(locale, key, params);
  const items = input.connections.map(
    (c) =>
      html`<div class="item"><strong>${c.client === '' ? t('nameless') : c.client}</strong><p class="soft">${t('since', { date: day(locale, c.createdAt) })} · ${c.lastUsedAt === null ? t('never_used') : t('last_used', { date: day(locale, c.lastUsedAt) })}<br>${c.scopes.join(', ')}</p><form method="post" action="${input.action}">${fields(input.hidden)}<input type="hidden" name="connection" value="${c.id}"><button name="decision" value="disconnect">${t('disconnect')}</button></form></div>`,
  );
  const title = t('connections');
  return page(
    ctx,
    locale,
    title,
    html`<h1>${title}</h1>${input.done ? html`<p role="status">${t('disconnected')}</p>` : NONE}${input.waiting.length === 0 ? NONE : html`<h2>${t('waiting')}</h2>${join(input.waiting.map((w) => html`<div class="item"><strong>${w.label}</strong><p class="soft">${t('asked_on', { date: day(locale, w.askedAt) })}</p><a class="button" href="${w.url}">${t('review')}</a></div>`))}<h2>${title}</h2>`}<p>${t('connections_lead', { app: input.app })}</p><p class="soft">${t('account', { email: input.email })}${otherLink(locale, input)}</p>${items.length === 0 ? html`<p>${t('none')}</p>` : join(items)}`,
  );
}

// ── what a person approves ───────────────────────────────────────────────

/** What a model or a stranger wrote, as it is read: nothing invisible, nothing that reorders the line. */
const visible = (value: string): string => value.replace(/(?![\n\t\u200D])[\p{Cc}\p{Cf}]/gu, '\uFFFD');

/** Every value of what is being approved, one per line, by its path. Nothing is left out. */
function linesOf(value: unknown, path: string, locale: ActionLocale): { readonly name: string; readonly value: string }[] {
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value);
    if (entries.length > 0) return entries.flatMap(([k, v]) => linesOf(v, path === '' ? k : `${path} › ${k}`, locale));
  }
  const shown = value === null || value === undefined || value === '' || typeof value === 'object' ? text(locale, 'empty') : typeof value === 'boolean' ? text(locale, value ? 'yes' : 'no') : value === REDACTED ? text(locale, 'secret') : String(value);
  return [{ name: path, value: shown }];
}

function list(value: unknown, locale: ActionLocale): Html {
  return html`<dl>${join(linesOf(value, '', locale).map((l) => html`<div>${l.name === '' ? NONE : html`<dt>${visible(l.name)}</dt>`}<dd>${visible(l.value)}</dd></div>`))}</dl>`;
}

const isEmpty = (value: unknown): boolean => value === null || value === undefined || (typeof value === 'object' && Object.keys(value).length === 0);

export function approvalPage(
  ctx: HttpContext,
  locale: ActionLocale,
  input: {
    readonly app: string;
    readonly action: string;
    readonly hidden: Hidden;
    readonly email: string;
    readonly other: Account['other'];
    readonly label: string;
    readonly reason: ApprovalReason;
    readonly key: string;
    readonly record: string | null;
    /** The record as the person sees it now; null when the app cannot say. */
    readonly current: unknown;
    readonly input: unknown;
    readonly preview: unknown;
    readonly expiresAt: Date;
  },
): Response {
  const t = (key: TextKey, params?: Readonly<Record<string, string>>): string => text(locale, key, params);
  const title = t('approve_title');
  const client = input.key === '' ? t('some_key') : `«${visible(input.key)}»`;
  const record =
    input.record === null
      ? NONE
      : html`<h2>${t('record_now')}</h2><dl><div><dt>${t('record_id')}</dt><dd>${visible(input.record)}</dd></div></dl>${isEmpty(input.current) ? NONE : list(input.current, locale)}`;
  return page(
    ctx,
    locale,
    title,
    html`<h1>${title}</h1><p>${t('approve_asks', { client, app: input.app })}</p><p><span class="to">${input.label}</span><br>${t(`why_${input.reason}`)}</p>${record}<h2>${t('data')}</h2>${isEmpty(input.input) ? html`<p>${t('no_data')}</p>` : list(input.input, locale)}${isEmpty(input.preview) ? NONE : html`<h2>${t('result')}</h2>${list(input.preview, locale)}`}<p class="warn">${t('approve_warn')}</p><p class="soft">${t('approve_terms', { date: day(locale, input.expiresAt) })}</p><form method="post" action="${input.action}">${fields(input.hidden)}<div class="row"><button class="go" name="decision" value="approve">${t('approve')}</button><button name="decision" value="decline">${t('decline')}</button></div></form><p class="soft row">${t('account', { email: input.email })}${otherLink(locale, input)}</p>`,
  );
}

export function decidedPage(ctx: HttpContext, locale: ActionLocale, state: 'approved' | 'declined' | 'gone', connectionsUrl: string): Response {
  const title = text(locale, `decided_${state}`);
  return page(ctx, locale, title, html`<h1 role="status">${title}</h1><p>${text(locale, `decided_${state}_lead`)}</p><p><a href="${connectionsUrl}">${text(locale, 'back')}</a></p>`, { status: state === 'gone' ? 404 : 200 });
}
