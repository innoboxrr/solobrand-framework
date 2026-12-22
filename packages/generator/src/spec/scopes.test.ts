/** Default scopes (P26-22-F2): what is written, what is left to a person, and that nothing else of app.json moves. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppSpec } from '../contracts.js';
import { policyFile } from '../pieces/backend/policy.js';
import { modelInfo } from '../pieces/backend/info.js';
import { parseSpec } from './parse.js';
import { declareScopes, unscopedActions } from './scopes.js';

const L = { es: 'x', en: 'x' };
const act = (more: Record<string, unknown> = {}) => ({ label: L, description: L, who: { user: true }, risk: 'safe', undone_by: 'nothing', ...more });
const app = (more: Record<string, unknown> = {}): string =>
  JSON.stringify({ app: 'demo', framework: '^0.2.14', locales: ['es', 'en'], naming: 'en', auth: { sessions: true, api_tokens: false }, models: { Note: { fields: { title: 'string' }, policy: { owner: 'user_id' } } }, ...more }, null, 2) + '\n';
const reasons = (text: string): Record<string, string> => Object.fromEntries(declareScopes(text).aside.map((a) => [a.id, a.reason]));

describe('declareScopes', () => {
  it('an owned model: read for list and show, write for the rest, and the app declares both', () => {
    const plan = declareScopes(app());
    expect(plan.added.map((a) => `${a.id} ${a.scope}`)).toEqual(['notes.list_notes notes:read', 'notes.show_note notes:read', 'notes.create_note notes:write', 'notes.update_note notes:write', 'notes.delete_note notes:write']);
    const parsed = parseSpec(plan.text);
    expect(parsed.ok && parsed.value.auth?.api_tokens).toEqual({ scopes: ['notes:read', 'notes:write'] });
    expect(parsed.ok && parsed.value.models['Note']?.policy).toEqual({ owner: 'user_id', scopes: { index: 'notes:read', show: 'notes:read', store: 'notes:write', update: 'notes:write', destroy: 'notes:write' } });
    // Twice changes nothing.
    const again = declareScopes(plan.text);
    expect(again.added).toEqual([]);
    expect(again.text).toBe(plan.text);
  });

  it('declared actions: a GET or kind read reads; what already has a scope, is public or is kept from the MCP stays', () => {
    const plan = declareScopes(
      app({
        actions: {
          'site.list_pages': act({ route: 'GET /api/site/pages' }),
          'site.count_pages': act({ kind: 'read' }),
          'site.save_page': act({ route: 'PUT /api/site/page' }),
          'site.scoped': act({ who: { user: true, scope: 'mine' } }),
          'site.open': act({ who: { public: true } }),
          'site.screen_only': act({ surfaces: ['ui', 'solobrand'] }),
        },
      }).replace('"api_tokens": false', '"api_tokens": { "scopes": ["mine"] }'),
    );
    expect(plan.added.filter((a) => a.id.startsWith('site.')).map((a) => `${a.id} ${a.scope}`)).toEqual(['site.list_pages site:read', 'site.count_pages site:read', 'site.save_page site:write']);
    expect((JSON.parse(plan.text) as AppSpec).auth?.api_tokens).toEqual({ scopes: ['mine', 'notes:read', 'notes:write', 'site:read', 'site:write'] });
  });

  it('ATTACK: a model with no owner is never opened: its scope would grant the action to every user', () => {
    const ownerless = app({ models: { Report: { fields: { title: 'string' } } } });
    expect(new Set(Object.values(reasons(ownerless)))).toEqual(new Set(['grants']));
    expect(declareScopes(ownerless).text).toBe(ownerless);
    // Why: with the scope, the policy that denied everyone lets any session in.
    const spec = JSON.parse(ownerless) as AppSpec;
    const policy = (s: AppSpec): string => policyFile(s, modelInfo(s, 'Report', s.models['Report'] as never)).contents;
    expect(policy(spec)).toContain('index: not granted by app.json');
    const opened = { ...spec, models: { Report: { ...spec.models['Report'], policy: { scopes: { index: 'reports:read' } } } } } as unknown as AppSpec;
    expect(policy(opened)).toContain("index: (user) => hasScope(user, 'reports:read')");
  });

  it('ATTACK: the team, money, people and buyers are never given a scope, whatever they are called', () => {
    const got = reasons(
      app({
        models: {
          Payment: { fields: { total: 'integer' }, policy: { owner: 'user_id' } },
          Reservation: { fields: { guestEmail: 'string', day: 'date' }, policy: { owner: 'user_id' } },
          Order: { fields: { who_is: 'email' }, policy: { owner: 'user_id' } },
        },
        actions: {
          'team.change_role': act(),
          'store.reset_password': act(),
          'orders.refund_order': act(),
          'catalog.update_price': act(),
          'store.export_customers': act({ kind: 'read' }),
          'store.archive': act({ record: 'Reservation' }),
          'orders.my_orders': act({ kind: 'read', who: { buyer: true } }),
        },
      }),
    );
    expect(got).toMatchObject({
      'payments.list_payments': 'money',
      'reservations.show_reservation': 'personal',
      'orders.list_orders': 'personal',
      'team.change_role': 'access',
      'store.reset_password': 'access',
      'orders.refund_order': 'money',
      'catalog.update_price': 'money',
      'store.export_customers': 'personal',
      'store.archive': 'personal',
      'orders.my_orders': 'buyer',
    });
  });

  it('ATTACK: a neutral name does not hide it: `money`, a `secret` field in or out, and services that reach people', () => {
    const got = reasons(
      app({
        actions: {
          'store.settle': act({ money: true }),
          'store.export_all': act({ kind: 'read', output: { rows: 'json | secret' } }),
          'store.look': act({ input: { who: 'string|secret' }, output: { who: 'string' } }),
          'store.announce': act({ services: ['mail.send'] }),
          'store.log_in_link': act({ services: ['identity.login'] }),
          'store.post': act({ services: ['social.publish'] }),
          'store.write_copy': act({ services: ['ai.text'], output: { secretary: 'string' } }),
        },
      }),
    );
    expect(got).toEqual({ 'store.settle': 'money', 'store.export_all': 'personal', 'store.look': 'personal', 'store.announce': 'outbound', 'store.log_in_link': 'outbound', 'store.post': 'outbound' });
    expect(new Set(Object.values(reasons(app({ models: { Entry: { fields: { body: 'text|secret' }, policy: { owner: 'user_id' } } } }))))).toEqual(new Set(['personal']));
  });

  it("an action a plugin's action undoes keeps its `who` (both must be the same)", () => {
    expect(reasons(app({ actions: { 'store.load_items': act({ undone_by: 'catalog.remove_item' }) } }))).toEqual({ 'store.load_items': 'undo' });
  });

  it('only the scopes move: every other byte, the layout and odd strings stay', () => {
    const text = '{\n\t"app": "demo", "framework": "^0.2.14",\n\t"auth": { "sessions": true },\n\t"models": {\n\t\t"Note": { "fields": { "title": "string|default:a}\\"{" }, "policy": { "owner": "user_id" }, "actions": ["index"] }\n\t},\n\t"actions": {\n\t\t"site.save": {\n\t\t\t"label": { "es": "}\\\\", "en": "\\u007b" }, "undone_by": "nothing",\n\t\t\t"who": {\n\t\t\t\t"user": true\n\t\t\t}\n\t\t}\n\t}\n}';
    expect(declareScopes(text).text).toBe(
      text
        .replace('{ "sessions": true }', '{ "sessions": true, "api_tokens": { "scopes": ["notes:read", "site:write"] } }')
        .replace('{ "owner": "user_id" }', '{ "owner": "user_id", "scopes": { "index": "notes:read" } }')
        .replace('\t\t\t\t"user": true\n', '\t\t\t\t"user": true,\n\t\t\t\t"scope": "site:write"\n'),
    );
    const noAuth = '{ "app": "demo", "models": { "Note": { "fields": {}, "policy": { "owner": "user_id" }, "actions": ["show"] } } }';
    expect(JSON.parse(declareScopes(noAuth).text)).toMatchObject({ auth: { api_tokens: { scopes: ['notes:read'] } }, models: { Note: { policy: { owner: 'user_id', scopes: { show: 'notes:read' } } } } });
  });

  it('the fixture app stays valid', () => {
    const text = readFileSync(fileURLToPath(new URL('../../fixtures/bookings.app.json', import.meta.url)), 'utf8');
    const plan = declareScopes(text);
    expect(parseSpec(plan.text).ok).toBe(true);
    expect(unscopedActions(JSON.parse(plan.text) as AppSpec)).toEqual([]);
  });
});
