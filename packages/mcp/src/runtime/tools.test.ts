import { declare, parseActionField, type ActionSpec } from '@solobrand/actions';
import { describe, expect, it } from 'vitest';
import { audienceOf } from './server.js';
import { fieldSchema, offerable, toolOf } from './tools.js';

const schema = (spec: string): unknown => {
  const parsed = parseActionField('f', spec);
  if (!parsed.ok) throw new Error(spec);
  return fieldSchema(parsed.field);
};

const base: ActionSpec = { label: { es: 'Ver', en: 'View' }, kind: 'read', who: { user: true, scope: 'x:read' }, risk: 'safe', undone_by: 'nothing' };

describe('fieldSchema: the app.json field syntax as JSON Schema', () => {
  it.each([
    ['string|min:2|max:9', { type: 'string', minLength: 2, maxLength: 9 }],
    ['email', { type: 'string', format: 'email' }],
    ['url', { type: 'string', format: 'uri' }],
    ['uuid', { type: 'string', format: 'uuid' }],
    ['date', { type: 'string', format: 'date' }],
    ['datetime|nullable', { type: ['string', 'null'], format: 'date-time' }],
    ['phone', { type: 'string', pattern: '^\\+[1-9][0-9]{1,14}$' }],
    ['integer|min:0|max:10', { type: 'integer', minimum: 0, maximum: 10 }],
    ['id', { type: 'integer', minimum: 1 }],
    ['money', { type: 'integer', description: 'Minor units (cents), a whole number.' }],
    ['boolean', { type: 'boolean' }],
    ['json', {}],
    ['enum:a,b', { type: 'string', enum: ['a', 'b'] }],
    ['string|secret', { type: 'string', writeOnly: true }],
  ])('%s', (spec, expected) => {
    expect(schema(spec)).toEqual(expected);
  });
});

describe('offerable: only what fits the door', () => {
  it('needs the mcp surface, no reserved argument, no `id` input on a record action', () => {
    expect(offerable(declare('x.view_thing', base))).toBe(true);
    expect(offerable(declare('x.view_thing', { ...base, surfaces: ['ui'] }))).toBe(false);
    for (const name of ['confirm', 'confirmation_id', 'idempotency_key']) expect(offerable(declare('x.view_thing', { ...base, input: { [name]: 'string' } }))).toBe(false);
    expect(offerable(declare('x.view_thing', { ...base, record: 'Thing', input: { id: 'integer' } }))).toBe(false);
    expect(offerable(declare('x.view_thing', { ...base, input: { bad: 'nonsense' } }))).toBe(false);
  });

  it('the tool speaks the connection language and names what costs credits', () => {
    const tool = toolOf(declare('x.view_thing', { ...base, credits: 'metered', services: ['ai.search'], description: { es: 'Una cosa.', en: 'A thing.' } }), 'es');
    expect(tool.title).toBe('Ver');
    expect(tool.description).toBe('Ver. Una cosa. Gasta créditos del dueño de la app, con un tope por persona y por día.');
    expect(tool.annotations.openWorldHint).toBe(true);
    const review = toolOf(declare('x.edit_thing', { ...base, kind: 'change', risk: 'review', undone_by: 'x.edit_thing', approval: 'none' }), 'en');
    expect(review.description).toContain('tell the person what you are about to do');
  });
});

describe('audienceOf', () => {
  it('a member is the team; any other user and a buyer are customers; a guest nobody', () => {
    expect(audienceOf({ kind: 'user' }, true)).toBe('team');
    expect(audienceOf({ kind: 'user' }, false)).toBe('customers');
    expect(audienceOf({ kind: 'buyer' }, false)).toBe('customers');
    expect(audienceOf({ kind: 'guest' }, false)).toBeNull();
  });
});
