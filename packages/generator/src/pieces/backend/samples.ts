/** Deterministic sample values (as TS source) for factories and generated tests. */
import { q } from './code.js';
import { stringLength, type Field } from './fields.js';

function clampInt(f: Field, v: number): number {
  let n = v;
  if (f.min !== null && n < f.min) n = Math.ceil(f.min);
  if (f.max !== null && n > f.max) n = Math.floor(f.max);
  return n;
}

function fit(s: string, len: number | null): string {
  return len === null ? s : s.slice(0, Math.max(1, len));
}

/** A valid literal; `variant` 1 gives a different valid value where the type allows it. */
export function sampleLiteral(f: Field, variant: 0 | 1 = 0): string {
  const n = variant + 1;
  const len = stringLength(f);
  switch (f.type) {
    case 'string':
    case 'text':
      return q(fit(`${f.name} ${n}`, len ?? f.max));
    case 'email':
      return q(variant === 0 ? 'ana@example.com' : 'beto@example.com');
    case 'url':
      return q(`https://example.com/${n}`);
    case 'phone':
      return q(`+1555100000${n}`);
    case 'uuid':
      return q(`00000000-0000-4000-8000-00000000000${n}`);
    case 'integer':
    case 'bigint': {
      const a = clampInt(f, f.min ?? 1);
      const b = clampInt(f, a + 1);
      return String(variant === 0 ? a : b === a ? clampInt(f, a - 1) : b);
    }
    case 'money': {
      const a = clampInt(f, 1000);
      const b = clampInt(f, 2500);
      return String(variant === 0 ? a : b);
    }
    case 'boolean':
      return variant === 0 ? 'true' : 'false';
    case 'date':
      return q(`2026-01-0${n}`);
    case 'datetime':
      return q(`2026-01-01T1${n}:00:00.000Z`);
    case 'json':
      return `{ n: ${n} }`;
    case 'enum':
      return q(f.values[variant] ?? f.values[0] ?? '');
  }
}

/** Factory value: like the sample, but unique-ish per sequence number for strings. */
export function factoryLiteral(f: Field): { code: string; usesSeq: boolean } {
  const len = stringLength(f);
  switch (f.type) {
    case 'string':
    case 'text': {
      const max = len ?? f.max;
      if (max !== null && max < f.name.length + 8) return { code: sampleLiteral(f), usesSeq: false };
      return { code: `\`${f.name} \${seq}\``, usesSeq: true };
    }
    case 'email':
      return { code: '`user${seq}@example.com`', usesSeq: true };
    case 'url':
      return { code: '`https://example.com/${seq}`', usesSeq: true };
    case 'phone':
      return { code: '`+1555${String(1000000 + seq)}`', usesSeq: true };
    case 'uuid':
      return { code: "`00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`", usesSeq: true };
    case 'datetime':
      return { code: `new Date(${sampleLiteral(f)})`, usesSeq: false };
    default:
      return { code: sampleLiteral(f), usesSeq: false };
  }
}

/** A value the field's rules reject, or null when no type rule can fail (e.g. free text without max). */
export function invalidLiteral(f: Field): string | null {
  const len = stringLength(f) ?? f.max;
  switch (f.type) {
    case 'string':
    case 'text':
      return len === null ? '12345' : `'x'.repeat(${len + 1})`;
    case 'email':
      return q('not-an-email');
    case 'url':
      return q('not a url');
    case 'phone':
      return q('12');
    case 'uuid':
      return q('not-a-uuid');
    case 'integer':
    case 'bigint':
      return f.min !== null ? String(Math.ceil(f.min) - 1) : q('not-a-number');
    case 'money':
      return q('12.50');
    case 'boolean':
      return q('maybe');
    case 'date':
    case 'datetime':
      return q('not-a-date');
    case 'json':
      return null;
    case 'enum':
      return q('__not_a_value__');
  }
}
