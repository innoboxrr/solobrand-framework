// @a-mano — written by `sb new`, the app's from here on (framework wiring of the two doors).
/**
 * The two doors, the assistant and the automations an app is born with (design «las apps nacen con MCP»):
 *
 *  - Door A, `POST /api/solobrand/actions`: SoloBrand (its MCP, its orb, its flows) runs the app's
 *    actions, signed with SOLOBRAND_ACTIONS_KEY, on behalf of one of the app's managers. Without
 *    the key it answers 503: SoloBrand sets the key when it deploys the app; a clone never carries it.
 *  - Door B, `/mcp`: the app's own MCP for its users' AI, with their API tokens or by signing in
 *    (the app's own OAuth 2.1, `/auth/oauth/*`: what Claude uses when a person adds the address). It
 *    is born OFF (and off again in a clone: the switch lives in the app's D1), OAuth included; the
 *    app's owner switches it on from SoloBrand, first for the team, later for customers.
 *
 *  - The assistant, `/api/assistant`: the same actions, talked to from the app's own screens
 *    (`<Assistant />`, web/src/layouts/AppLayout.tsx), with the session of whoever is there. Born off too.
 *
 *  - The automations, `/api/automations`: what runs by itself when something happens (app/automations.ts).
 *
 * All run every action through the same runner, gates and audit as the screen. Framework wiring:
 * app.json lists these routes in `public` (their credential is their own) and `actions_exempt`.
 */
import { solobrandActions, type SolobrandActorUser } from '@solobrand/actions';
import { dbTokens } from '@solobrand/db';
import type { HttpContext, Router } from '@solobrand/http';
import { appAssistant, assistantSettingsOperations } from '@solobrand/mcp/assistant';
import { appMcp, mcpSettingsOperations } from '@solobrand/mcp/runtime';
import spec from '../../app.json';
import { actions } from '../actions.generated.js';
import { automations } from '../automations.js';
import { plugins } from '../plugins.generated.js';
import { managerEmails } from '../providers/AuthServiceProvider.js';

/** The app's actions and every plugin's: one catalog for both doors. */
const catalog = [...actions, ...plugins.actions];

/**
 * Door A runs as one of the app's managers (APP_MANAGERS) with that e-mail, VERIFIED — never as
 * anyone else: with open registration, someone could register a manager's e-mail first (SB·6b).
 */
async function manager(ctx: HttpContext, actor: { readonly email: string }): Promise<SolobrandActorUser | null> {
  if (!managerEmails(ctx.app.env).has(actor.email)) return null;
  const db = ctx.container.make(dbTokens.database);
  const row = await db.first<{ id: number; email: string; email_verified_at: string | null }>(
    'select id, email, email_verified_at from users where lower(email) = ? and email_verified_at is not null limit 1',
    [actor.email],
  );
  return row === null ? null : { id: row.id, email: row.email, emailVerifiedAt: row.email_verified_at };
}

// `operations`: how SoloBrand's console reads and moves the switches (door B, the assistant) and the credit caps.
const doorA = solobrandActions({ actions: catalog, actor: manager, operations: { ...mcpSettingsOperations(), ...assistantSettingsOperations() } });
const doorB = appMcp({ actions: catalog, name: spec.app, oauth: true });
// `instructions`: what it should know about this app (its business, its tone, what not to promise).
const assistant = appAssistant({ actions: catalog, name: spec.app });

export function solobrandRoutes(router: Router): void {
  // What SoloBrand reads after each deploy: public, no secret, no switch (an off door is not announced).
  router.get('/.well-known/solobrand.json', (ctx) =>
    Response.json({ capabilities: { actions: doorA.capability(ctx), mcp: doorB.capability(ctx) } }, { headers: { 'Cache-Control': 'no-store' } }),
  );
  // Written literally: `sb verify --strict` must be able to read every route that writes.
  router.post('/api/solobrand/actions', (ctx) => doorA.handle(ctx));
  router.post('/mcp', (ctx) => doorB.handle(ctx));
  router.get('/mcp', (ctx) => doorB.handle(ctx));
  router.delete('/mcp', (ctx) => doorB.handle(ctx));
  // Door B's OAuth 2.1: discovery, the client's registration, the person's consent, tokens, and
  // the page where each person sees and ends their connections.
  router.get('/.well-known/oauth-protected-resource', (ctx) => doorB.oauth.handle(ctx));
  router.get('/.well-known/oauth-protected-resource/mcp', (ctx) => doorB.oauth.handle(ctx));
  router.get('/.well-known/oauth-authorization-server', (ctx) => doorB.oauth.handle(ctx));
  router.post('/auth/oauth/register', (ctx) => doorB.oauth.handle(ctx));
  router.get('/auth/oauth/authorize', (ctx) => doorB.oauth.handle(ctx));
  router.post('/auth/oauth/authorize', (ctx) => doorB.oauth.handle(ctx));
  router.post('/auth/oauth/token', (ctx) => doorB.oauth.handle(ctx));
  router.post('/auth/oauth/revoke', (ctx) => doorB.oauth.handle(ctx));
  router.get('/auth/oauth/connections', (ctx) => doorB.oauth.handle(ctx));
  router.post('/auth/oauth/connections', (ctx) => doorB.oauth.handle(ctx));
  // The assistant: whether it is there for this person, and one turn of the conversation.
  router.get('/api/assistant', (ctx) => assistant.handle(ctx));
  router.post('/api/assistant', (ctx) => assistant.handle(ctx));
  // The automations (app/automations.ts): only for who manages the app, each route an action of its own.
  router.group({ middleware: ['auth'] }, (r) => {
    r.get('/api/automations/access', automations.access);
    r.get('/api/automations', automations.list);
    r.post('/api/automations', automations.create);
    r.put('/api/automations/:id', automations.update);
    r.delete('/api/automations/:id', automations.remove);
    r.post('/api/automations/:id/switch', automations.toggle);
    r.post('/api/automations/runs/:id/review', automations.review);
    r.post('/api/automations/runs/:id/approve', automations.approve);
    r.post('/api/automations/runs/:id/decline', automations.decline);
  });
}
