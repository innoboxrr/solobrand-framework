/**
 * The schema is English (`sb verify`): no table, column or index name of the app may carry a
 * Spanish word (`spanish-words.ts`). Only user-visible text is Spanish, through `lang/`.
 *
 * It judges the FINAL schema, not the history. A migration that already ran in production can
 * never be edited or removed, so an app fixes a Spanish table with a later migration (create the
 * English one and drop the old, or rename). The check therefore replays every migration statically,
 * in name (timestamp) order — the app's `database/migrations/*.ts` and each plugin's
 * `plugins/<id>/migrations/*.ts` — through `create`, `table`, `drop`, `dropIfExists`, `rename`,
 * `dropColumn`, `renameColumn` and the common `raw(sql)` statements, and judges only what is left.
 * A drop by a loop variable is followed when the loop runs over a literal array: `for (const t of
 * ['a', 'b'])`, `for (const t of TABLES)` with a `const TABLES = [...]` of the file, or `.forEach`.
 * A drop it cannot follow is reported once, as an advisory (`schema_unverifiable`, never failing):
 * what existed before it may be gone, so those names are not judged.
 * Framework migrations (auth, platform, the plugin states table) are not scanned.
 *
 * It reads source text, never runs it: a migration whose `up` it cannot read (a computed name, a
 * helper that builds the tables) is skipped, not an error.
 *
 * A genuine proper noun is declared in the migration file that introduces it:
 *   // sb-allow-identifier: <word or identifier>[, <another>]
 */
import type { FileSystem } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { finding, sortFindings, type CheckFinding } from './support.js';
import { identifierWords, normalizeWord, spanishBase } from './spanish-words.js';

const MIGRATION_NAME = /^\d{4}_\d{2}_\d{2}_\d{6}_[a-z0-9]+(?:_[a-z0-9]+)*$/;
const ALLOW = /sb-allow-identifier\s*:\s*([^\n*]+)/g;

interface Origin {
  readonly file: string;
  readonly line: number;
  readonly allow: ReadonlySet<string>;
}

interface Table {
  origin: Origin | null; // null: a table the app did not create (auth's `users`): its name is not the app's
  unsure?: Origin; // a later drop the replay could not follow (this origin) may have removed it: not judged
  readonly columns: Map<string, Origin>;
  readonly indexes: Map<string, Origin>;
}

export type SchemaState = Map<string, Table>;

/** One `up` found in a file, with the source it is read from. */
interface Found {
  readonly name: string;
  readonly file: string;
  readonly src: Source;
  readonly param: string;
  readonly body: readonly [number, number];
}

// ---------------------------------------------------------------- source reading

interface Literal {
  readonly end: number; // index of the closing quote
  readonly value: string | null; // null: a template literal with `${}`
}

/** The text with comments and string contents blanked (same length), and the string literals by start. */
class Source {
  readonly code: string;
  readonly strings = new Map<number, Literal>();
  private readonly lineStarts: number[] = [0];

  constructor(readonly text: string) {
    const out = text.split('');
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') this.lineStarts.push(i + 1);
    let i = 0;
    const blank = (from: number, to: number): void => {
      for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
    };
    while (i < text.length) {
      const c = text[i];
      const next = text[i + 1];
      if (c === '/' && next === '/') {
        const end = text.indexOf('\n', i);
        const stop = end === -1 ? text.length : end;
        blank(i, stop);
        i = stop;
      } else if (c === '/' && next === '*') {
        const end = text.indexOf('*/', i + 2);
        const stop = end === -1 ? text.length : end + 2;
        blank(i, stop);
        i = stop;
      } else if (c === "'" || c === '"' || c === '`') {
        let j = i + 1;
        let value = '';
        let dynamic = false;
        while (j < text.length && text[j] !== c) {
          if (text[j] === '\\' && j + 1 < text.length) {
            value += text[j + 1];
            j += 2;
            continue;
          }
          if (c === '`' && text[j] === '$' && text[j + 1] === '{') dynamic = true;
          if (c !== '`' && text[j] === '\n') break; // unterminated: stop at the line
          value += text[j];
          j++;
        }
        this.strings.set(i, { end: j, value: dynamic ? null : value });
        blank(i + 1, j);
        i = j + 1;
      } else i++;
    }
    this.code = out.join('');
  }

  line(index: number): number {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.lineStarts[mid] ?? 0) <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }

  /** Index of the bracket that closes the one at `open`, or -1. */
  close(open: number): number {
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
    const stack: string[] = [];
    for (let i = open; i < this.code.length; i++) {
      const c = this.code[i] ?? '';
      if (c in pairs) stack.push(pairs[c] ?? '');
      else if (c === ')' || c === ']' || c === '}') {
        if (stack.pop() !== c) return -1;
        if (stack.length === 0) return i;
      }
    }
    return -1;
  }

  /** Index of the `{` that encloses `index`, or -1. */
  enclosingBrace(index: number): number {
    let depth = 0;
    for (let i = index - 1; i >= 0; i--) {
      const c = this.code[i];
      if (c === '}' || c === ')' || c === ']') depth++;
      else if (c === '{' || c === '(' || c === '[') {
        if (depth === 0) return c === '{' ? i : -1;
        depth--;
      }
    }
    return -1;
  }

  skipSpace(i: number): number {
    while (i < this.code.length && /\s/.test(this.code[i] ?? '')) i++;
    return i;
  }

  /** The static string literal at `i` (after spaces), with its position. */
  stringAt(i: number): { value: string; at: number } | null {
    const at = this.skipSpace(i);
    const lit = this.strings.get(at);
    return lit === undefined || lit.value === null ? null : { value: lit.value, at };
  }

  /** The top-level argument ranges of the call whose `(` is at `open`. */
  args(open: number): [number, number][] {
    const end = this.close(open);
    if (end === -1) return [];
    const out: [number, number][] = [];
    let start = open + 1;
    let depth = 0;
    for (let i = open + 1; i < end; i++) {
      const c = this.code[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      else if (c === ',' && depth === 0) {
        out.push([start, i]);
        start = i + 1;
      }
    }
    if (this.code.slice(start, end).trim() !== '') out.push([start, end]);
    return out;
  }

  /** The string literals of an argument: one (`'a'`) or an array of them (`['a', 'b']`). */
  stringsIn(range: [number, number]): { value: string; at: number }[] {
    const out: { value: string; at: number }[] = [];
    for (const [at, lit] of this.strings) if (at >= range[0] && at < range[1] && lit.value !== null) out.push({ value: lit.value, at });
    return out.sort((a, b) => a.at - b.at);
  }
}

const IDENT = /^[A-Za-z_$][\w$]*/;

/**
 * A function at `i`: `(p) => …`, `p => …`, `async (p) => …`, `function (p) {…}` or a method's
 * `(p) {…}`. Returns its first parameter and the body range, or null.
 */
function readFunction(src: Source, i: number): { param: string; body: [number, number] } | null {
  const code = src.code;
  i = src.skipSpace(i);
  if (code.startsWith('async', i) && !/[\w$]/.test(code[i + 5] ?? '')) i = src.skipSpace(i + 5);
  if (code.startsWith('function', i) && !/[\w$]/.test(code[i + 8] ?? '')) {
    i = src.skipSpace(i + 8);
    const name = IDENT.exec(code.slice(i));
    if (name) i = src.skipSpace(i + name[0].length);
  }
  let param: string;
  if (code[i] === '(') {
    const end = src.close(i);
    if (end === -1) return null;
    const first = IDENT.exec(code.slice(i + 1, end).trim());
    if (!first) return null;
    param = first[0];
    i = src.skipSpace(end + 1);
    if (code[i] === ':') {
      // a return type: skip to `=>` or `{`
      while (i < code.length && code[i] !== '{' && !code.startsWith('=>', i)) i++;
    }
  } else {
    const id = IDENT.exec(code.slice(i));
    if (!id) return null;
    param = id[0];
    i = src.skipSpace(i + id[0].length);
  }
  if (code.startsWith('=>', i)) i = src.skipSpace(i + 2);
  if (code[i] === '{') {
    const end = src.close(i);
    return end === -1 ? null : { param, body: [i + 1, end] };
  }
  // an expression body: up to the next top-level `,` `)` `}` `]` or `;`
  let depth = 0;
  for (let j = i; j < code.length; j++) {
    const c = code[j];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return { param, body: [i, j] };
      depth--;
    } else if ((c === ',' || c === ';') && depth === 0) return { param, body: [i, j] };
  }
  return { param, body: [i, code.length] };
}

/** The `up` member of the object `{` at `open`: method or property. */
function findUp(src: Source, open: number, end: number): { param: string; body: [number, number] } | null {
  const code = src.code;
  let depth = 0;
  for (let i = open + 1; i < end; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && code.startsWith('up', i) && !/[\w$.]/.test(code[i - 1] ?? '') && !/[\w$]/.test(code[i + 2] ?? '')) {
      const after = src.skipSpace(i + 2);
      if (code[after] === '(') return readFunction(src, after);
      if (code[after] === ':') return readFunction(src, after + 1);
    }
  }
  return null;
}

/** Every migration with a readable `up` in one file. */
function migrationsIn(file: string, text: string): Found[] {
  const src = new Source(text);
  const out: Found[] = [];
  const NAME = /(?<![\w$])name\s*:\s*/g;
  for (const m of src.code.matchAll(NAME)) {
    const lit = src.stringAt((m.index ?? 0) + m[0].length);
    if (lit === null || !MIGRATION_NAME.test(lit.value)) continue;
    const open = src.enclosingBrace(m.index ?? 0);
    if (open === -1) continue;
    const end = src.close(open);
    if (end === -1) continue;
    const up = findUp(src, open, end);
    if (up !== null) out.push({ name: lit.value, file, src, ...up });
  }
  return out;
}

/** The string literals of the array `[` at `open`, or null when an element is anything else. */
function literalArray(src: Source, open: number): string[] | null {
  if (src.code[open] !== '[') return null;
  const out: string[] = [];
  for (const el of src.args(open)) {
    const lit = src.stringAt(el[0]);
    const end = lit === null ? undefined : src.strings.get(lit.at)?.end;
    if (lit === null || end === undefined || src.code.slice(end + 1, el[1]).trim() !== '') return null; // the literal alone
    out.push(lit.value);
  }
  return out;
}

/** The literal array an iterable expression ending at `end` (exclusive) or starting at `start` names. */
function iterableNames(src: Source, at: { start: number } | { end: number }): string[] | null {
  const code = src.code;
  if ('start' in at) {
    const i = src.skipSpace(at.start);
    if (code[i] === '[') return literalArray(src, i);
    const id = IDENT.exec(code.slice(i));
    return id === null ? null : constArray(src, id[0]);
  }
  let j = at.end - 1;
  while (j >= 0 && /\s/.test(code[j] ?? '')) j--;
  if (code[j] === ']') {
    let depth = 0;
    for (let k = j; k >= 0; k--) {
      const c = code[k];
      if (c === ']' || c === ')' || c === '}') depth++;
      else if (c === '[' || c === '(' || c === '{') {
        depth--;
        if (depth === 0) return c === '[' ? literalArray(src, k) : null;
      }
    }
    return null;
  }
  const id = /[A-Za-z_$][\w$]*$/.exec(code.slice(0, j + 1));
  return id === null ? null : constArray(src, id[0]);
}

/** An identifier inside a RegExp (`$` is its only special character). */
const escapeName = (name: string): string => name.replaceAll('$', '\\$');

/** `const NAME = [...]` (or `let`, with a type or `as const`) of the file, as literals. */
function constArray(src: Source, name: string): string[] | null {
  const re = new RegExp(String.raw`(?<![\w$.])(?:const|let)\s+${escapeName(name)}\s*(?::[^=]+)?=\s*\[`, 'g');
  const all = [...src.code.matchAll(re)];
  if (all.length !== 1) return null; // none, or shadowed: not followable
  const m = all[0];
  return m === undefined ? null : literalArray(src, (m.index ?? 0) + m[0].length - 1);
}

/**
 * The table names a non-literal `drop(x)` argument stands for: the loop variable of
 * `for (const x of [...])`, `for (const x of NAME)`, `[...].forEach((x) => …)` or
 * `NAME.forEach(x => …)`, with NAME a literal array of the file. null: not followable.
 */
function droppedNames(src: Source, arg: [number, number], scope: readonly [number, number]): string[] | null {
  const name = src.code.slice(arg[0], arg[1]).trim();
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return null;
  const e = escapeName(name);
  const before = src.code.slice(scope[0], arg[0]);
  let best: { index: number; names: string[] | null } | null = null;
  for (const m of before.matchAll(new RegExp(String.raw`for\s*\(\s*(?:const|let|var)\s+${e}\s+of\s+`, 'g'))) {
    const index = scope[0] + (m.index ?? 0);
    best = { index, names: iterableNames(src, { start: index + m[0].length }) };
  }
  for (const m of before.matchAll(new RegExp(String.raw`\.\s*forEach\s*\(\s*(?:async\s*)?(?:\(\s*${e}\s*(?::[^)]*)?\)|${e})\s*=>`, 'g'))) {
    const index = scope[0] + (m.index ?? 0);
    if (best === null || index > best.index) best = { index, names: iterableNames(src, { end: index }) };
  }
  return best?.names ?? null;
}

// ---------------------------------------------------------------- replay

function allowsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(ALLOW)) for (const w of (m[1] ?? '').split(/[\s,]+/)) if (w !== '') out.add(normalizeWord(w));
  return out;
}

const SCHEMA_CALL = (p: string) => new RegExp(`(?<![\\w$.])${p}\\s*\\.\\s*(create|table|drop|dropIfExists|rename|raw)\\s*\\(`, 'g');
const BLUEPRINT_CALL = (p: string) => new RegExp(`(?<![\\w$.])${p}\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`, 'g');

/** Blueprint methods whose first string argument is not a new column. */
const NOT_A_COLUMN = new Set(['unique', 'index', 'primary', 'foreign', 'dropColumn', 'dropColumns', 'renameColumn', 'dropIndex', 'dropUnique', 'dropPrimary', 'dropForeign', 'timestamps', 'softDeletes']);

class Replay {
  readonly tables: SchemaState = new Map();

  private table(name: string): Table {
    let t = this.tables.get(name);
    if (t === undefined) {
      t = { origin: null, columns: new Map(), indexes: new Map() };
      this.tables.set(name, t);
    }
    return t;
  }

  create(name: string, origin: Origin): Table {
    const t: Table = { origin, columns: new Map(), indexes: new Map() };
    this.tables.set(name, t);
    return t;
  }

  alter(name: string): Table {
    return this.table(name);
  }

  drop(name: string): void {
    this.tables.delete(name);
  }

  rename(from: string, to: string, origin: Origin): void {
    const t = this.tables.get(from) ?? { origin: null, columns: new Map(), indexes: new Map() };
    this.tables.delete(from);
    t.origin = origin;
    this.tables.set(to, t);
  }

  dropIndex(name: string): void {
    for (const t of this.tables.values()) t.indexes.delete(name);
  }

  run(m: Found, allow: ReadonlySet<string>): void {
    const { src, file } = m;
    const at = (index: number): Origin => ({ file, line: src.line(index), allow });
    const re = SCHEMA_CALL(m.param);
    re.lastIndex = m.body[0];
    for (let hit = re.exec(src.code); hit !== null && hit.index < m.body[1]; hit = re.exec(src.code)) {
      const open = hit.index + hit[0].length - 1;
      const args = src.args(open);
      const first = args[0] === undefined ? null : src.stringAt(args[0][0]);
      switch (hit[1]) {
        case 'create':
        case 'table': {
          if (first === null) break;
          const t = hit[1] === 'create' ? this.create(first.value, at(first.at)) : this.alter(first.value);
          const cb = args[1] === undefined ? null : readFunction(src, args[1][0]);
          if (cb !== null) this.blueprint(src, cb, t, at);
          break;
        }
        case 'drop':
        case 'dropIfExists': {
          if (first !== null) {
            this.drop(first.value);
            break;
          }
          const names = args[0] === undefined ? null : droppedNames(src, args[0], m.body);
          if (names !== null) for (const n of names) this.drop(n);
          else if (args[0] !== undefined) for (const t of this.tables.values()) t.unsure ??= at(args[0][0]);
          break;
        }
        case 'rename': {
          const to = args[1] === undefined ? null : src.stringAt(args[1][0]);
          if (first !== null && to !== null) this.rename(first.value, to.value, at(to.at));
          break;
        }
        case 'raw':
          if (first !== null) this.sql(first.value, (offset) => at(first.at + 1 + offset));
          break;
      }
      re.lastIndex = Math.max(re.lastIndex, src.close(open) + 1);
    }
  }

  private blueprint(src: Source, cb: { param: string; body: [number, number] }, t: Table, at: (i: number) => Origin): void {
    const re = BLUEPRINT_CALL(cb.param);
    re.lastIndex = cb.body[0];
    for (let hit = re.exec(src.code); hit !== null && hit.index < cb.body[1]; hit = re.exec(src.code)) {
      const method = hit[1] ?? '';
      const open = hit.index + hit[0].length - 1;
      const args = src.args(open);
      const first = args[0] === undefined ? null : src.stringAt(args[0][0]);
      const second = args[1] === undefined ? null : src.stringAt(args[1][0]);
      if (method === 'unique' || method === 'index' || method === 'primary') {
        if (second !== null) t.indexes.set(second.value, at(second.at));
      } else if (method === 'dropColumn' || method === 'dropColumns') {
        for (const a of args) for (const s of src.stringsIn(a)) t.columns.delete(s.value);
      } else if (method === 'renameColumn') {
        if (first !== null && second !== null) {
          t.columns.delete(first.value);
          t.columns.set(second.value, at(second.at));
        }
      } else if (method === 'dropIndex' || method === 'dropUnique' || method === 'dropPrimary') {
        if (first !== null) t.indexes.delete(first.value);
      } else if (!NOT_A_COLUMN.has(method)) {
        if (first !== null) t.columns.set(first.value, at(first.at));
        else if (method === 'id' && args.length === 0) t.columns.set('id', at(hit.index));
      }
    }
  }

  /** The common DDL in `raw(sql)`; anything else is ignored. `at(offset)` places an identifier. */
  sql(sql: string, at: (offset: number) => Origin): void {
    const ID = String.raw`(?:"([^"]+)"|\x60([^\x60]+)\x60|\[([^\]]+)\]|([A-Za-z_][\w$]*))`;
    const idOf = (m: RegExpExecArray, from: number): string => m[from] ?? m[from + 1] ?? m[from + 2] ?? m[from + 3] ?? '';
    // where the n-th identifier group of a statement starts, relative to the whole SQL
    const offsetOf = (m: RegExpExecArray, stmtStart: number, id: string): number => stmtStart + (m.index ?? 0) + Math.max(0, m[0].lastIndexOf(id));
    let stmtStart = 0;
    for (const stmt of sql.split(';')) {
      const start = stmtStart;
      stmtStart += stmt.length + 1;
      const s = stmt.replace(/--[^\n]*/g, (x) => ' '.repeat(x.length));
      let m: RegExpExecArray | null;
      if ((m = new RegExp(String.raw`^\s*create\s+(?:temp(?:orary)?\s+)?table\s+(?:if\s+not\s+exists\s+)?${ID}\s*\(`, 'i').exec(s))) {
        const name = idOf(m, 1);
        const t = this.create(name, at(offsetOf(m, start, name)));
        const open = (m.index ?? 0) + m[0].length - 1;
        // the definitions: split on the commas at the top level of the parentheses
        let depth = 0;
        let partStart = open + 1;
        for (let i = open + 1; i < s.length; i++) {
          const c = s[i];
          if (c === '(') depth++;
          else if (c === ')' && depth > 0) depth--;
          else if ((c === ',' && depth === 0) || c === ')') {
            this.sqlColumn(t, s.slice(partStart, i), start + partStart, at);
            partStart = i + 1;
            if (c === ')') break;
          }
        }
      } else if ((m = new RegExp(String.raw`^\s*alter\s+table\s+${ID}\s+rename\s+to\s+${ID}`, 'i').exec(s))) {
        const to = idOf(m, 5);
        this.rename(idOf(m, 1), to, at(offsetOf(m, start, to)));
      } else if ((m = new RegExp(String.raw`^\s*alter\s+table\s+${ID}\s+rename\s+(?:column\s+)?${ID}\s+to\s+${ID}`, 'i').exec(s))) {
        const t = this.alter(idOf(m, 1));
        const to = idOf(m, 9);
        t.columns.delete(idOf(m, 5));
        t.columns.set(to, at(offsetOf(m, start, to)));
      } else if ((m = new RegExp(String.raw`^\s*alter\s+table\s+${ID}\s+add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?${ID}`, 'i').exec(s))) {
        const col = idOf(m, 5);
        if (!/^(constraint|primary|unique|foreign|check|index|key)$/i.test(col)) this.alter(idOf(m, 1)).columns.set(col, at(offsetOf(m, start, col)));
      } else if ((m = new RegExp(String.raw`^\s*alter\s+table\s+${ID}\s+drop\s+(?:column\s+)?(?:if\s+exists\s+)?${ID}`, 'i').exec(s))) {
        this.alter(idOf(m, 1)).columns.delete(idOf(m, 5));
      } else if ((m = new RegExp(String.raw`^\s*drop\s+table\s+(?:if\s+exists\s+)?${ID}`, 'i').exec(s))) {
        this.drop(idOf(m, 1));
      } else if ((m = new RegExp(String.raw`^\s*create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?${ID}\s+on\s+${ID}`, 'i').exec(s))) {
        const name = idOf(m, 1);
        this.alter(idOf(m, 5)).indexes.set(name, at(offsetOf(m, start, name)));
      } else if ((m = new RegExp(String.raw`^\s*drop\s+index\s+(?:if\s+exists\s+)?${ID}`, 'i').exec(s))) {
        this.dropIndex(idOf(m, 1));
      }
    }
  }

  private sqlColumn(t: Table, part: string, offset: number, at: (offset: number) => Origin): void {
    const m = /^\s*(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][\w$]*))/.exec(part);
    if (m === null) return;
    const name = m[1] ?? m[2] ?? m[3] ?? m[4] ?? '';
    const where = offset + m[0].lastIndexOf(name);
    if (/^constraint$/i.test(name)) {
      const c = /^\s*constraint\s+(?:"([^"]+)"|`([^`]+)`|([A-Za-z_][\w$]*))/i.exec(part);
      const cname = c?.[1] ?? c?.[2] ?? c?.[3];
      if (c && cname) t.indexes.set(cname, at(offset + c[0].lastIndexOf(cname)));
      return;
    }
    if (/^(primary|unique|foreign|check|key|index)$/i.test(name)) return;
    t.columns.set(name, at(where));
  }
}

// ---------------------------------------------------------------- the check

/** Replays the given migration files (root-relative path → text) and returns the final schema. */
export function replaySchema(files: Readonly<Record<string, string>>): SchemaState {
  const found: { m: Found; allow: ReadonlySet<string> }[] = [];
  for (const [file, text] of Object.entries(files)) {
    const allow = allowsOf(text);
    for (const m of migrationsIn(file, text)) found.push({ m, allow });
  }
  found.sort((a, b) => (a.m.name < b.m.name ? -1 : a.m.name > b.m.name ? 1 : a.m.file < b.m.file ? -1 : a.m.file > b.m.file ? 1 : 0));
  const replay = new Replay();
  const seen = new Set<string>();
  for (const { m, allow } of found) {
    if (seen.has(m.name)) continue; // the migrator refuses duplicates; judge the first
    seen.add(m.name);
    replay.run(m, allow);
  }
  return replay.tables;
}

/** The first Spanish word of `identifier` that its origin does not allow, or null. */
export function spanishWordIn(identifier: string, allow: ReadonlySet<string> = new Set()): string | null {
  if (allow.has(normalizeWord(identifier))) return null;
  for (const w of identifierWords(identifier)) {
    const base = spanishBase(w);
    if (base !== null && !allow.has(w) && !allow.has(base)) return w;
  }
  return null;
}

/** Findings for every Spanish identifier left in the final schema. */
export function judgeSchema(tables: SchemaState): CheckFinding[] {
  const out: CheckFinding[] = [];
  // what a drop the replay could not follow may have removed: counted on that drop, never judged
  const unsure = new Map<string, { origin: Origin; count: number }>();
  for (const [name, t] of tables) {
    const judge = (identifier: string, origin: Origin): void => {
      const word = spanishWordIn(identifier, origin.allow);
      if (word === null) return;
      if (t.unsure === undefined) {
        out.push(finding('spanish_identifier', origin.file, 'generator.finding.spanish_identifier', { table: name, identifier, word }, origin.line));
        return;
      }
      const key = `${t.unsure.file}:${t.unsure.line}`;
      const seen = unsure.get(key) ?? { origin: t.unsure, count: 0 };
      seen.count++;
      unsure.set(key, seen);
    };
    if (t.origin !== null) judge(name, t.origin);
    for (const [col, origin] of t.columns) judge(col, origin);
    for (const [idx, origin] of t.indexes) judge(idx, origin);
  }
  for (const { origin, count } of unsure.values()) {
    out.push({ ...finding('schema_unverifiable', origin.file, 'generator.finding.schema_unverifiable', { count }, origin.line), advisory: true });
  }
  return sortFindings(out);
}

const SOURCE = /\.(ts|mts|js|mjs)$/;
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** The app's migration files: `database/migrations/*` and `plugins/<id>/migrations/*`. */
export async function appMigrationFiles(fs: FileSystem, root: string): Promise<Record<string, string>> {
  const paths = [
    ...(await listFiles(fs, root, 'database/migrations')),
    ...(await listFiles(fs, root, 'plugins')).filter((p) => /^plugins\/[^/]+\/migrations\//.test(p)),
  ].filter((p) => SOURCE.test(p) && !TEST.test(p) && !p.endsWith('.d.ts'));
  const out: Record<string, string> = {};
  for (const p of paths) {
    const text = await fs.read(joinPath(root, p));
    if (text !== null) out[p] = text;
  }
  return out;
}

/** `sb verify`: a Spanish table, column or index name left in the app's final schema. */
export async function checkSchemaIdentifiers(fs: FileSystem, root: string): Promise<CheckFinding[]> {
  return judgeSchema(replaySchema(await appMigrationFiles(fs, root)));
}
