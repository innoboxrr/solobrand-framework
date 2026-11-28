/** Small SQL helpers for factories and assertions: identifiers validated, values always bound. */
import type { Primitive } from '@solobrand/db';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Quotes a table/column name after validating it; anything odd is refused, never escaped. */
export function identifier(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`@solobrand/testing: invalid SQL identifier ${JSON.stringify(name)}`);
  return `"${name}"`;
}

/** A value as D1 binds it (booleans → 0/1, Date → ISO, objects → JSON). */
export function toPrimitive(value: unknown): Primitive {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return Number(value);
  return JSON.stringify(value);
}

/** `"a" = ? AND "b" IS NULL` and its params. */
export function whereClause(conditions: Readonly<Record<string, unknown>>): { sql: string; params: Primitive[] } {
  const parts: string[] = [];
  const params: Primitive[] = [];
  for (const [column, raw] of Object.entries(conditions)) {
    const value = toPrimitive(raw);
    if (value === null) parts.push(`${identifier(column)} IS NULL`);
    else {
      parts.push(`${identifier(column)} = ?`);
      params.push(value);
    }
  }
  return { sql: parts.length === 0 ? '1 = 1' : parts.join(' AND '), params };
}
