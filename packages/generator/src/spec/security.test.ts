/**
 * SEC-009: names and values from app.json reach generated TypeScript and file
 * paths. parseSpec refuses anything that is not a plain identifier, and the
 * engine re-checks the spec so no piece ever sees a hostile name.
 */
import { describe, expect, it } from 'vitest';
import type { AppSpec, PieceGenerator } from '../contracts.js';
import { generate, generateWith } from '../engine/generate.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseSpec, validateSpec } from './parse.js';

const hostileModels = [
  'X {} ; globalThis.pwned = 1; export class Y',
  '../../../../tmp/Pwned',
  'Nota/../../Pwned',
  'Nota\\..\\Pwned',
  "Nota'); globalThis.pwned = 1; ('",
  'Nota\nexport const pwned = 1',
  'Nota\u0000',
  `N${'a'.repeat(64)}`,
  'Model',
  'Promise',
  'Request',
];

const withModel = (name: string, model: Record<string, unknown> = { fields: { titulo: 'string' } }): unknown => ({ app: 'notas', models: { [name]: model } });

describe('SEC-009: parseSpec is a strict gate', () => {
  it.each(hostileModels)('refuses the model name %j with its path', (name) => {
    const r = parseSpec(withModel(name));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.error.errors ?? {})).toContain(`models.${name}`);
  });

  it.each([
    "titulo'); globalThis.pwned = 1; ('",
    '__proto__',
    'constructor',
    'class',
    'a/../b',
    'Titulo',
    `t${'a'.repeat(64)}`,
  ])('refuses the field name %j', (field) => {
    const issues = validateSpec(withModel('Nota', { fields: { [field]: 'string' } }));
    expect(issues.map((i) => i.path)).toContain(`models.Nota.fields.${field}`);
  });

  it.each(['../x', 'user id', "x'); y('", 'constructor', 'id'])('refuses the owner column %j', (owner) => {
    const issues = validateSpec(withModel('Nota', { fields: { titulo: 'string' }, policy: { owner } }));
    expect(issues.map((i) => i.path)).toContain('models.Nota.policy.owner');
  });

  it.each(["a'; b", 'nota creada', 'Nota.Creada', 'nota.\nx'])('refuses the event name %j', (event) => {
    const issues = validateSpec(withModel('Nota', { fields: { titulo: 'string' }, events: { store: event } }));
    expect(issues.map((i) => i.path)).toEqual(['models.Nota.events.store']);
  });

  it.each(["notas:write'", 'Notas:write', 'a:b:c', 'a b'])('refuses the scope %j', (scope) => {
    const issues = validateSpec({ app: 'notas', auth: { api_tokens: { scopes: [scope] } }, models: { Nota: { fields: { titulo: 'string' } } } });
    expect(issues.map((i) => i.path)).toEqual(['auth.api_tokens.scopes[0]']);
  });

  it.each(["enum:a,b'c", 'enum:a,b\\c', 'string|default:x\'); drop table users; --', 'string|default:a\\nb'])('refuses unsafe values in field specs (%j)', (spec) => {
    const issues = validateSpec(withModel('Nota', { fields: { titulo: spec } }));
    expect(issues.map((i) => i.key)).toContain('generator.spec.unsafe_value');
  });

  it('refuses __proto__ keys anywhere, also from JSON text', () => {
    const r = parseSpec('{"app":"notas","models":{"Nota":{"fields":{"__proto__":"string","t":"string"}}}}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.errors).toEqual({ 'models.Nota.fields.__proto__': ['generator.spec.reserved_name'] });
    expect(validateSpec(JSON.parse('{"__proto__":{"x":1},"app":"notas","models":{}}')).map((i) => i.path)).toEqual(['__proto__']);
  });

  it.each(['__proto__', 'constructor', 'prototype'])('SEC-014: a top-level %s key is an err Result with its path, never a throw', (k) => {
    const r = parseSpec(`{"app":"notas","${k}":{"x":1},"models":{"Nota":{"fields":{"t":"string"}}}}`);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.error.errors ?? {})).toEqual([k]);
    expect(Object.getOwnPropertyDescriptor(r.error.errors, k)?.value).toEqual(['generator.spec.reserved_name']);
    expect(Object.getPrototypeOf(r.error.errors)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it('refuses app names that are not short kebab-case', () => {
    for (const app of ['../x', 'a/b', 'A', `a${'b'.repeat(64)}`]) expect(validateSpec({ app, models: { Nota: { fields: { t: 'string' } } } }).map((i) => i.path)).toEqual(['app']);
  });
});

describe('SEC-009: the engine never hands a hostile spec to a piece', () => {
  it.each(hostileModels)('generate() refuses %j before any piece runs', async (name) => {
    let called = false;
    const spy: PieceGenerator = { name: 'spy', generate: () => ((called = true), []) };
    const fs = memoryFileSystem();
    await expect(generateWith(withModel(name) as AppSpec, fs, { root: '' }, [spy])).rejects.toMatchObject({ code: 'validation_failed' });
    expect(called).toBe(false);
    expect(fs.files.size).toBe(0);
  });

  it('with the real pieces too', async () => {
    const fs = memoryFileSystem();
    await expect(generate(withModel('../../../../tmp/Pwned') as AppSpec, fs, { root: '' })).rejects.toMatchObject({ code: 'validation_failed' });
    expect(fs.files.size).toBe(0);
  });
});
