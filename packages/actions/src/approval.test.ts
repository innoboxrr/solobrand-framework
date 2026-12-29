import { describe, expect, it } from 'vitest';
import { approvalReason, mayNeedApproval } from './approval.js';
import type { ActionSpec } from './contracts.js';
import { declarationProblems, declare } from './declaration.js';
import { catalogEntry } from './solobrand.js';

const base: ActionSpec = { label: { es: 'x', en: 'x' }, kind: 'change', who: { user: true, scope: 'x:write' }, risk: 'review', undone_by: 'shop.update_thing' };
const why = (id: string, spec: Partial<ActionSpec> = {}, input: Record<string, unknown> = {}) => approvalReason(declare(id, { ...base, ...spec }), input);

describe('what a key asks for and a person approves, from the declaration', () => {
  it.each([
    ['catalog.create_product', { approval: 'none' }],
    ['orders.update_status', { approval: 'none' }],
    ['orders.list_orders', { kind: 'read', risk: 'safe', undone_by: 'nothing' }],
  ] as [string, Partial<ActionSpec>][])('%s runs by itself', (id, spec) => expect(why(id, spec)).toBeNull());

  it.each([
    ['catalog.delete_product', {}, 'delete'],
    ['catalog.remove_photo', {}, 'delete'],
    ['blog.publish_post', {}, 'publish'],
    ['site.activate_template', {}, 'publish'],
    ['reviews.reply_review', {}, 'write'],
    ['crm.create_campaign', {}, 'write'],
    ['orders.refund_order', { risk: 'confirm', money: true, undone_by: 'irreversible' }, 'money'],
    ['orders.create_order', {}, 'purchase'],
    ['staff.invite_person', {}, 'access'],
    ['shop.update_member', {}, 'access'],
    ['users.update_profile', {}, 'access'],
    ['legal.update_settings', {}, 'unclassified'],
    ['orders.update_order_status', {}, 'unclassified'],
    ['stock.close_day', { risk: 'confirm', undone_by: 'irreversible' }, 'irreversible'],
    // Nobody has said, and the id does not either.
    ['stock.reconcile_units', { risk: 'safe' }, 'unclassified'],
  ] as [string, Partial<ActionSpec>, string][])('%s waits', (id, spec, reason) => expect(why(id, spec)).toBe(reason));

  // No verb and no input makes a change harmless: only its author says so.
  it.each([
    ['posts.update_post', { data: { published: true } }],
    ['posts.update_post', { is_active: true }],
    ['posts.update_post', { active: true }],
    ['posts.update_post', { draft: false }],
    ['posts.update_post', { publish_now: true }],
    ['site.save_page', { content: {} }],
    ['settings.update_domain', { domain: 'x.test' }],
    ['store.update_bank_account', { clabe: '0' }],
    ['store.save_tax', { rate: 0 }],
    ['apps.create_integration', {}],
    ['data.edit_script', {}],
    ['products.update_product', { price: 0 }],
    ['coupons.create_coupon', { percent: 100 }],
    ['notes.create_note', { body: 'x' }],
  ] as [string, Record<string, unknown>][])('%s %j waits: nobody classified it', (id, input) => {
    const d = declare(id, { ...base, risk: 'safe' });
    expect(approvalReason(d, input)).toBe('unclassified');
    expect(mayNeedApproval(d)).toBe(true);
  });

  it('a read whose route is not a GET is not taken at its word', () => {
    const read = { kind: 'read', risk: 'safe', undone_by: 'nothing' } as const;
    expect(why('notes.list_notes', { ...read, route: 'GET /api/notes' })).toBeNull();
    expect(why('notes.list_notes', { ...read, route: 'POST /api/notes/search' })).toBe('unclassified');
    expect(why('notes.list_notes', { ...read, route: 'POST /api/notes/search', approval: 'none' })).toBeNull();
  });

  it('the input chooses the reason the person reads', () => {
    const input = { title: 'string', published: 'boolean|sometimes', role: 'string|sometimes', notify_customer: 'boolean|sometimes', status: 'string|sometimes' };
    expect(why('pages.update_page', { input }, { title: 'x' })).toBe('unclassified');
    expect(why('pages.update_page', { input }, { title: 'x', published: true })).toBe('publish');
    // Taking it down is seen by the public too.
    expect(why('pages.update_page', { input }, { published: false })).toBe('publish');
    expect(why('pages.update_page', { input }, { role: 'admin' })).toBe('access');
    expect(why('pages.update_page', { input }, { notify_customer: true })).toBe('write');
    expect(why('pages.update_page', { input }, { status: 'x' })).toBe('unclassified');
  });

  it('its developer classifies it; none never lets go of money, deletes, confirm or the irreversible', () => {
    expect(why('stock.reconcile_units', { approval: 'none' })).toBeNull();
    expect(why('catalog.update_product', { approval: 'publish' })).toBe('publish');
    expect(why('catalog.delete_product', { approval: 'none' })).toBe('delete');
    expect(why('orders.settle_order', { approval: 'none', money: true, risk: 'confirm' })).toBe('money');
    expect(why('stock.close_day', { approval: 'none', risk: 'confirm' })).toBe('irreversible');
    const keys = (id: string, spec: object) => declarationProblems(id, { ...base, ...spec }).map((p) => p.key);
    expect(keys('stock.reconcile_units', { approval: 'none' })).toEqual([]);
    expect(keys('stock.reconcile_units', { approval: 'maybe' })).toEqual(['actions.spec.enum']);
    for (const [id, spec] of [['catalog.delete_product', {}], ['stock.close_day', { risk: 'confirm' }], ['stock.close_day', { risk: 'confirm', undone_by: 'irreversible' }]] as const) expect(keys(id, { ...spec, approval: 'none' })).toEqual(['actions.spec.approval_none']);
  });

  it('generates lets go only of what does nothing but spend on AI', () => {
    const ai = { approval: 'generates', risk: 'confirm', undone_by: 'irreversible', credits: 'metered', services: ['ai.image'] } as const;
    expect(why('content.create_image', ai)).toBeNull();
    expect(why('content.create_image', { ...ai, money: true })).toBe('money');
    expect(why('content.delete_image', ai)).toBe('delete');
    expect(why('content.create_image', { ...ai, services: ['ai.image', 'social.publish'] })).toBe('irreversible');
    expect(why('content.create_image', { ...ai, credits: 'none' })).toBe('irreversible');
    const keys = (id: string, spec: object) => declarationProblems(id, { ...base, ...spec }).map((p) => p.key);
    expect(keys('content.create_image', ai)).toEqual([]);
    expect(keys('content.create_image', { ...ai, services: ['ai.image', 'social.publish'] })).toEqual(['actions.spec.approval_generates']);
  });

  it("SoloBrand's catalog carries what the author declared, and nothing when nobody did", () => {
    const entry = (spec: Partial<ActionSpec> = {}) => catalogEntry(declare('stock.reconcile_units', { ...base, ...spec }));
    expect(entry()).not.toHaveProperty('approval');
    expect(entry({ approval: 'none' })).toHaveProperty('approval', 'none');
    expect(entry({ approval: 'publish' })).toHaveProperty('approval', 'publish');
  });

  it('a declaration built by hand without the field is one nobody classified', () => {
    const { approval: _gone, ...bare } = declare('stock.reconcile_units', base);
    expect(approvalReason(bare as never, {})).toBe('unclassified');
  });
});
