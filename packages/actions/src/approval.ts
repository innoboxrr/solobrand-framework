/**
 * Which calls that arrive with a key wait for a person, and why. Reading does not. A change does, unless
 * its declaration says otherwise: `approval: 'none'`, its developer looked and it runs by itself. Nothing
 * else lets one go: no friendly verb, no harmless-looking input. And `none` never lets go of money, of
 * what cannot be undone nor of what deletes. The words below only choose the reason the person reads.
 */
import type { ActionApproval, ActionDeclaration, ActionInput, ApprovalReason } from './contracts.js';

export const ACTION_APPROVALS: readonly ActionApproval[] = ['none', 'generates', 'delete', 'publish', 'write', 'purchase', 'money', 'access'];

const set = (words: string): ReadonlySet<string> => new Set(words.split(' '));

const DELETE = set('delete destroy purge erase wipe clear empty forget');
const VERBS: readonly (readonly [ApprovalReason, ReadonlySet<string>])[] = [
  ['delete', set('remove discard')],
  ['publish', set('publish unpublish activate deactivate launch deploy schedule release')],
  ['write', set('send reply notify email message call remind broadcast contact')],
  ['access', set('invite grant revoke promote demote')],
  ['money', set('refund charge payout withdraw capture collect')],
  ['purchase', set('buy purchase order subscribe renew upgrade pay checkout')],
];
const NOUNS: readonly (readonly [ApprovalReason, ReadonlySet<string>])[] = [
  ['access', set('user users member members owner owners role roles permission permissions invitation invitations invite invites token tokens key keys password passwords session sessions access credential credentials manager managers administrator administrators webhook webhooks')],
  ['money', set('payment payments refund refunds charge charges payout payouts invoice invoices transfer transfers withdrawal withdrawals')],
  ['purchase', set('order orders purchase purchases checkout subscription subscriptions')],
  ['write', set('message messages email emails mail mails sms whatsapp newsletter newsletters campaign campaigns notification notifications reply replies broadcast broadcasts reminder reminders')],
  // Not one thing: moving an order's status may charge, write to someone or cancel. Its developer says.
  ['unclassified', set('status state settings setting config configuration')],
];
const MAKES = set('create add save duplicate generate');

const FIELDS: readonly (readonly [ApprovalReason, RegExp])[] = [
  ['access', /^(is_)?(admin|owner|owner_id|role|roles|permission|permissions|scopes?|password)$/],
  ['publish', /^((is_)?(publish|published|public|visible|live)|visibility|(publish|published|scheduled)_at)$/],
  ['write', /^(notify|send)(_[a-z0-9_]+)?$/],
  ['unclassified', /^(status|state)$/],
];

const wordsOf = (d: ActionDeclaration): { readonly module: readonly string[]; readonly verb: string; readonly noun: readonly string[] } => {
  const [module = '', name = ''] = d.id.split('.');
  const [verb = '', ...noun] = name.split('_');
  return { module: module.split('_'), verb, noun };
};

/** What the id, the fields given and the services show; null when nothing does. */
function seen(d: ActionDeclaration, fields: readonly string[]): ApprovalReason | null {
  const { module, verb, noun } = wordsOf(d);
  for (const [reason, words] of VERBS) if (words.has(verb)) return reason;
  for (const [reason, words] of NOUNS) {
    if (!noun.some((w) => words.has(w)) && !(reason === 'access' && module.some((w) => words.has(w)))) continue;
    // Making an order buys and making a message writes; changing one may be anything.
    return (reason === 'purchase' || reason === 'write') && !MAKES.has(verb) ? 'unclassified' : reason;
  }
  for (const [reason, field] of FIELDS) if (fields.some((f) => field.test(f))) return reason;
  return null;
}

/** What no `approval: 'none'` lets go. */
export function alwaysAsks(d: Pick<ActionDeclaration, 'id' | 'money' | 'risk' | 'undone_by'>): boolean {
  return d.money || d.risk === 'confirm' || d.undone_by === 'irreversible' || DELETE.has(d.id.split('.')[1]?.split('_')[0] ?? '');
}

/** Whether all it can do is spend the owner's capped credits on AI: the only thing `generates` lets go. */
export function onlyGenerates(d: Pick<ActionDeclaration, 'id' | 'money' | 'credits' | 'services'>): boolean {
  return !d.money && d.credits !== 'none' && d.services.length > 0 && d.services.every((s) => s.startsWith('ai.')) && !DELETE.has(d.id.split('.')[1]?.split('_')[0] ?? '');
}

function reasonOf(d: ActionDeclaration, fields: readonly string[]): ApprovalReason | null {
  // «It only reads» is not enough when its own route writes.
  if (d.kind === 'read' && d.risk !== 'confirm' && !d.money && (d.route === null || d.route.startsWith('GET '))) return null;
  if (d.money) return 'money';
  if (DELETE.has(wordsOf(d).verb)) return 'delete';
  // Read as unknown: a declaration built by hand may lack the field, and then nobody has said anything.
  const said = d.approval as ActionApproval | null | undefined;
  if (said === 'generates' && onlyGenerates(d)) return null;
  if (said !== null && said !== undefined && said !== 'none' && said !== 'generates') return said;
  if (alwaysAsks(d)) {
    const why = seen(d, fields);
    return why === null || why === 'unclassified' ? 'irreversible' : why;
  }
  if (said === 'none') return null;
  return seen(d, fields) ?? 'unclassified';
}

/** Why this call, asked with a key, waits for a person; null when it runs by itself. */
export function approvalReason(d: ActionDeclaration, input: ActionInput): ApprovalReason | null {
  return reasonOf(d, Object.keys(input).filter((k) => input[k] !== undefined));
}

/** Whether it waits, whatever its input (the input only changes the reason). */
export function mayNeedApproval(d: ActionDeclaration): boolean {
  return reasonOf(d, Object.keys(d.input)) !== null;
}
