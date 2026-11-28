/** T-GE-2, T-GE-3, T-IN-5 — parseSpec is the gate every app.json (human, AI or prompt) goes through. */
import { describe, expect, it } from 'vitest';
import { parseSpec } from '@solobrand/generator';

const base = () => ({ app: 'demo', models: { Nota: { fields: { titulo: 'string|max:120' }, policy: { owner: 'user_id' } } } });
const refused = (json: unknown) => {
  const r = parseSpec(json);
  return !r.ok;
};

describe('parseSpec refuses what would reach code or paths (T-GE-2, T-GE-3)', () => {
  it('a valid spec passes (the gate is not just closed)', () => {
    expect(parseSpec(base()).ok).toBe(true);
  });

  it.each([
    ['app name with ..', { ...base(), app: '../../x' }],
    ['app name with quote', { ...base(), app: "demo');x('" }],
    ['model name with code', { app: 'demo', models: { 'X {} ; globalThis.pwned = 1; export class Y': { fields: { a: 'string' } } } }],
    ['model name with /', { app: 'demo', models: { 'Nota/../Y': { fields: { a: 'string' } } } }],
    ['field name with quote', { app: 'demo', models: { Nota: { fields: { "a'); x('": 'string' } } } }],
    ['field type unknown', { app: 'demo', models: { Nota: { fields: { a: 'string|evil:1' } } } }],
    ['enum value with code', { app: 'demo', models: { Nota: { fields: { e: "enum:a,b'); x('" } } } }],
    ['event with code', { app: 'demo', models: { Nota: { fields: { a: 'string' }, events: { store: "x.y'); z('" } } } }],
    ['scope with code', { app: 'demo', models: { Nota: { fields: { a: 'string' }, policy: { owner: 'user_id', scopes: { index: "a'); z('" } } } } }],
    ['owner declared as a field (client-settable)', { app: 'demo', models: { Nota: { fields: { user_id: 'integer' }, policy: { owner: 'user_id' } } } }],
    ['unknown public action', { app: 'demo', models: { Nota: { fields: { a: 'string' }, policy: { public: ['delete_all'] } } } }],
    ['models is an array', { app: 'demo', models: [] }],
    ['not an object', 'app.json'],
  ])('refuses %s', (_w, json) => {
    expect(refused(json)).toBe(true);
  });

  it.each(['__proto__', 'constructor', 'prototype'])('refuses %s as a model or field name, even as an own JSON key', (k) => {
    expect(refused(JSON.parse(`{"app":"demo","models":{"${k}":{"fields":{"a":"string"}}}}`))).toBe(true);
    expect(refused(JSON.parse(`{"app":"demo","models":{"Nota":{"fields":{"${k}":"string"}}}}`))).toBe(true);
  });

  it('a __proto__ key never pollutes Object.prototype during parsing', () => {
    try {
      parseSpec(JSON.parse('{"app":"demo","__proto__":{"polluted":true},"models":{"Nota":{"fields":{"a":"string"},"__proto__":{"policy":{"public":["destroy"]}}}}}'));
    } catch {
      /* SEC-014: may throw; pollution is what this test is about */
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(({} as Record<string, unknown>)['policy']).toBeUndefined();
  });

  // SEC-014: specError() collects errors in a plain object keyed by JSON path; a top-level
  // `__proto__` or `constructor` key makes `errors[path]` the prototype / Object, and `.push` throws.
  it.fails.each(['__proto__', 'constructor'])('SEC-014: a top-level %s key is reported as a Result, never thrown', (k) => {
    const r = parseSpec(JSON.parse(`{"app":"demo","${k}":{"x":1},"models":{"Nota":{"fields":{"a":"string"}}}}`));
    expect(r.ok).toBe(false);
  });

  it('an inherited policy (via __proto__) never opens an action', () => {
    const r = parseSpec(JSON.parse('{"app":"demo","models":{"Nota":{"fields":{"a":"string"},"__proto__":{"policy":{"public":["destroy","update"]}}}}}'));
    if (r.ok) {
      const model = (r.value.models as Record<string, { policy?: { public?: readonly string[] } }>)['Nota'];
      expect(model?.policy?.public ?? []).not.toContain('destroy');
    }
  });

  it('errors name their JSON path (the AI author can fix the right line)', () => {
    const r = parseSpec({ app: 'demo', models: { Nota: { fields: { "a'b": 'string' } } } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.error)).toMatch(/models\.Nota\.fields/);
  });
});
