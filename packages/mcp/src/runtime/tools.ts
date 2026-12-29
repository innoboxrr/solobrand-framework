/**
 * An action as an MCP tool (design §3.4): the name is the action's id, the description its label
 * (and description) in the connection's language, the input schema derived from its declared
 * `input`, and the annotations from what it declares. Nothing here is written by hand per app.
 *
 * Three argument names are the door's own and never an action's input: `confirm` and
 * `confirmation_id` (to run what a person approved) and `idempotency_key`. An action that
 * declares an input with one of those names is not offered on the door (fail closed).
 */
import { mayNeedApproval, parseActionField, type ActionDeclaration, type ActionField, type ActionLocale, type ActionSurface } from '@solobrand/actions';

export const MCP_RESERVED_ARGUMENTS: readonly string[] = ['confirm', 'confirmation_id', 'idempotency_key'];

export type JsonSchema = Readonly<Record<string, unknown>>;

export interface McpTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  readonly annotations: {
    readonly title: string;
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
  };
}

const E164 = '^\\+[1-9][0-9]{1,14}$';

function numberRule(rules: readonly string[], name: string): number | null {
  const rule = rules.find((r) => r.startsWith(`${name}:`));
  if (rule === undefined) return null;
  const n = Number(rule.slice(name.length + 1));
  return Number.isFinite(n) ? n : null;
}

/** One field as JSON Schema. Validation still happens in the runner: this only guides the model. */
export function fieldSchema(field: ActionField): JsonSchema {
  const out: Record<string, unknown> = {};
  let type: string | null;
  switch (field.type) {
    case 'integer':
    case 'int':
    case 'bigint':
    case 'id':
    case 'money':
      type = 'integer';
      break;
    case 'boolean':
    case 'bool':
      type = 'boolean';
      break;
    case 'json':
      type = null;
      break;
    default:
      type = 'string';
  }
  if (field.type === 'email') out['format'] = 'email';
  if (field.type === 'url') out['format'] = 'uri';
  if (field.type === 'uuid') out['format'] = 'uuid';
  if (field.type === 'date') out['format'] = 'date';
  if (field.type === 'datetime') out['format'] = 'date-time';
  if (field.type === 'phone' || field.type === 'phone_e164') out['pattern'] = E164;
  if (field.type === 'money') out['description'] = 'Minor units (cents), a whole number.';
  const inRule = field.rules.find((r) => r.startsWith('in:'));
  if (inRule !== undefined) out['enum'] = inRule.slice(3).split(',').filter((v) => v !== '');
  const min = numberRule(field.rules, 'min');
  const max = numberRule(field.rules, 'max');
  if (type === 'string') {
    if (min !== null) out['minLength'] = min;
    if (max !== null) out['maxLength'] = max;
  } else if (type === 'integer') {
    const floor = field.type === 'id' ? Math.max(1, min ?? 1) : min;
    if (floor !== null) out['minimum'] = floor;
    if (max !== null) out['maximum'] = max;
  }
  if (type !== null) out['type'] = field.nullable ? [type, 'null'] : type;
  if (Array.isArray(out['enum']) && field.nullable) out['enum'] = [...(out['enum'] as string[]), null];
  if (field.secret) out['writeOnly'] = true;
  return out;
}

/** Whether an action can be a tool of the door at all (its declaration fits the door's arguments). */
export function offerable(decl: ActionDeclaration, surface: ActionSurface = 'mcp'): boolean {
  if (!decl.surfaces.includes(surface)) return false;
  if (Object.keys(decl.input).some((k) => MCP_RESERVED_ARGUMENTS.includes(k))) return false;
  if (decl.record !== null && Object.prototype.hasOwnProperty.call(decl.input, 'id')) return false;
  for (const [name, spec] of Object.entries(decl.input)) if (!parseActionField(name, spec).ok) return false;
  return true;
}

const NOTES: Readonly<Record<ActionLocale, { confirm: string; steps: string; review: string; credits: string; record: string; confirmArg: string; confirmationArg: string; idempotency: string }>> = {
  es: {
    confirm:
      'Puede necesitar la aprobación de una persona, que la da en la pantalla de la app y no por aquí: entonces la primera llamada no hace nada y devuelve una vista previa, un confirmation_id y un enlace (approval_url). Dale el enlace y, cuando lo apruebe, vuelve a llamar con los mismos datos, confirm: true y ese confirmation_id.',
    steps: 'Va en dos pasos: la primera llamada no hace nada y devuelve una vista previa y un confirmation_id; dile a la persona qué vas a crear y vuelve a llamar con confirm: true y ese confirmation_id.',
    review: 'Cambia datos: di a la persona qué vas a hacer antes de hacerlo.',
    credits: 'Gasta créditos del dueño de la app, con un tope por persona y por día.',
    record: 'El id del registro.',
    confirmArg: 'true después de que la persona lo aprobó en la pantalla de la app.',
    confirmationArg: 'El confirmation_id que devolvió la primera llamada.',
    idempotency: 'Opcional: la misma clave en un reintento devuelve el mismo resultado sin volver a correr.',
  },
  en: {
    confirm:
      "It may need a person's approval, given on the app's screen and not here: the first call then does nothing and returns a preview, a confirmation_id and a link (approval_url). Give them the link and, once they approve, call again with the same data, confirm: true and that confirmation_id.",
    steps: 'It takes two steps: the first call does nothing and returns a preview and a confirmation_id; tell the person what you are about to make and call again with confirm: true and that confirmation_id.',
    review: 'It changes data: tell the person what you are about to do before doing it.',
    credits: "It spends the app owner's credits, with a cap per person and per day.",
    record: "The record's id.",
    confirmArg: "true after the person approved it on the app's screen.",
    confirmationArg: 'The confirmation_id the first call returned.',
    idempotency: 'Optional: the same key on a retry returns the same result without running again.',
  },
};

/** The tool for an action, in a language. Call `offerable` first. */
export function toolOf(decl: ActionDeclaration, locale: ActionLocale): McpTool {
  const notes = NOTES[locale];
  const asks = mayNeedApproval(decl);
  // `generates` waits for nobody and still takes its two steps, with its preview in between.
  const steps = asks || decl.risk === 'confirm';
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  if (decl.record !== null) {
    properties['id'] = { type: ['integer', 'string'], description: notes.record };
    required.push('id');
  }
  for (const [name, spec] of Object.entries(decl.input)) {
    const parsed = parseActionField(name, spec);
    if (!parsed.ok) continue;
    properties[name] = fieldSchema(parsed.field);
    if (!parsed.field.rules.includes('sometimes') && !parsed.field.nullable) required.push(name);
  }
  if (steps) {
    properties['confirm'] = { type: 'boolean', description: notes.confirmArg };
    properties['confirmation_id'] = { type: 'string', description: notes.confirmationArg };
  }
  if (decl.kind === 'change') properties['idempotency_key'] = { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9_.:-]+$', description: notes.idempotency };

  const title = decl.label[locale];
  const lines = [title + '.'];
  if (decl.description !== null) lines.push(decl.description[locale]);
  if (asks) lines.push(notes.confirm);
  else if (steps) lines.push(notes.steps);
  else if (decl.kind === 'change' && decl.risk === 'review') lines.push(notes.review);
  if (decl.credits !== 'none') lines.push(notes.credits);

  return {
    name: decl.id,
    title,
    description: lines.join(' '),
    inputSchema: { type: 'object', properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false },
    annotations: {
      title,
      readOnlyHint: decl.kind === 'read',
      destructiveHint: decl.kind === 'change' && (decl.undone_by === 'irreversible' || decl.risk === 'confirm'),
      idempotentHint: decl.kind === 'read',
      openWorldHint: decl.services.length > 0,
    },
  };
}
