/** P24-172: the APP_KEY rule, its published data (app-key-rules.json) and its vectors. */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_KEY_RULES, generateAppKey, isStrongAppKey } from './app-key.js';

const FILE = fileURLToPath(new URL('../app-key-rules.json', import.meta.url));

/** A fixed, strong key to build the vectors from (43 chars, 30+ distinct). */
const GOOD = 'q7Lk2V9wZp4Rt8NcBm1YhD6sFj3GaE5uKx0OiTnWvQe';
const VECTORS: readonly { readonly key: unknown; readonly why: string }[] = [
  { key: GOOD, why: 'base64url, 43 characters, no word' },
  { key: `${GOOD}AA==`, why: 'base64 with padding' },
  { key: GOOD.replace(/-/g, '+'), why: 'base64 alphabet' },
  { key: GOOD.slice(0, 42), why: 'too short (42)' },
  { key: `${GOOD.slice(0, 40)}xXx`, why: 'contains xxx (any case)' },
  { key: `${GOOD.slice(0, 39)}Todo`, why: 'contains todo' },
  { key: `${GOOD.slice(0, 39)}YOUR`, why: 'contains your' },
  { key: `${GOOD.slice(0, 37)}change`, why: 'contains change' },
  { key: `${GOOD.slice(0, 36)}example`, why: 'contains example' },
  { key: `${GOOD.slice(0, 37)}secret`, why: 'contains secret' },
  { key: `${GOOD.slice(0, 32)}placeholder`, why: 'contains placeholder' },
  { key: `${GOOD.slice(0, 42)}!`, why: 'a character outside the alphabet' },
  { key: `${GOOD}===`, why: 'more than two padding characters' },
  { key: 'abcdefghijklmno'.repeat(3), why: 'only 15 distinct characters' },
  { key: 'abcdefghijklmnop'.repeat(3), why: '16 distinct characters' },
  { key: 12345, why: 'not a string' },
];

async function expected(): Promise<string> {
  const doc = {
    ...APP_KEY_RULES,
    about:
      'The APP_KEY rule of SoloBrand apps (@solobrand/core isStrongAppKey). A key is accepted when it is a string of at least minLength characters, the whole of it matches alphabet, it has at least minDistinct distinct characters, and it contains none of words, case-insensitive, anywhere. A generator draws 32 random bytes as base64url and draws again until the key is accepted. vectors: keys with the expected verdict.',
    vectors: VECTORS.map((v) => ({ key: v.key, strong: isStrongAppKey(v.key), why: v.why })),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

describe('APP_KEY rule (P24-172)', () => {
  it('app-key-rules.json is exactly the rule and its verdicts (UPDATE_CONFORMANCE=1 rewrites it)', async () => {
    const want = await expected();
    if (process.env['UPDATE_CONFORMANCE'] === '1') writeFileSync(FILE, want);
    expect(readFileSync(FILE, 'utf8')).toBe(want);
  });

  it('is not relaxed: the words, the length and the distinct count are the template’s since 0.1.1', () => {
    expect(APP_KEY_RULES.words).toEqual(['change', 'example', 'secret', 'placeholder', 'your', 'todo', 'xxx']);
    expect([APP_KEY_RULES.minLength, APP_KEY_RULES.minDistinct]).toEqual([43, 16]);
    const verdicts = Object.fromEntries(VECTORS.map((v) => [v.why, isStrongAppKey(v.key)]));
    expect(verdicts).toMatchObject({ 'base64url, 43 characters, no word': true, 'contains xxx (any case)': false, 'too short (42)': false, 'only 15 distinct characters': false, '16 distinct characters': true });
  });

  it('a generated key is always accepted (30 000 draws), base64url of 32 bytes', () => {
    for (let i = 0; i < 30_000; i++) {
      const k = generateAppKey();
      if (!isStrongAppKey(k)) throw new Error(`refused: ${k}`);
    }
    expect(generateAppKey()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
