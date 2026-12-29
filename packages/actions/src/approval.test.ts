import { describe, expect, it } from 'vitest';
import { approvalReason, mayNeedApproval } from './approval.js';
import type { ActionSpec } from './contracts.js';
import { declarationProblems, declare } from './declaration.js';

const base: ActionSpec = { label: { es: 'x', en: 'x' }, kind: 'change', who: { user: true, scope: 'x:write' }, risk: 'review', undone_by: 'shop.update_thing' };
const why = (id: string, spec: Partial<ActionSpec> = {}, input: Record<string, unknown> = {}) => approvalReason(declare(id, { ...base, ...spec }), input);

describe('what a key asks for and a person approves, from the declaration', () => {
  it.each([
    ['catalog.create_product', {}],
    ['catalog.update_product', {}],
    ['blog.save_post', {}],
    ['blog.draft_post', { credits: 'metered', services: ['ai.chat'] }],
    ['catalog.move_product', {}],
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
    // The app's data goes out to another service.
    ['stock.update_units', { credits: 'fixed', services: ['erp.sync'] }, 'unclassified'],
  ] as [string, Partial<ActionSpec>, string][])('%s waits', (id, spec, reason) => expect(why(id, spec)).toBe(reason));

  it('the same action waits only when its input does something delicate', () => {
    const input = { title: 'string', published: 'boolean|sometimes', role: 'string|sometimes', notify_customer: 'boolean|sometimes', status: 'string|sometimes' };
    expect(why('pages.update_page', { input }, { title: 'x' })).toBeNull();
    expect(why('pages.update_page', { input }, { title: 'x', published: true })).toBe('publish');
    // Taking it down is seen by the public too.
    expect(why('pages.update_page', { input }, { published: false })).toBe('publish');
    expect(why('pages.update_page', { input }, { role: 'admin' })).toBe('access');
    expect(why('pages.update_page', { input }, { notify_customer: true })).toBe('write');
    expect(why('pages.update_page', { input }, { status: 'x' })).toBe('unclassified');
    expect(mayNeedApproval(declare('pages.update_page', { ...base, input }))).toBe(true);
    expect(mayNeedApproval(declare('pages.update_page', { ...base, input: { title: 'string' } }))).toBe(false);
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

  it('a declaration built by hand without the field is one nobody classified', () => {
    const { approval: _gone, ...bare } = declare('stock.reconcile_units', base);
    expect(approvalReason(bare as never, {})).toBe('unclassified');
  });
});
