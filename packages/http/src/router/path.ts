/**
 * Route path patterns: `/bookings/:id`, constrained `/bookings/:id(\d+)`.
 *
 * A pattern compiles once to an anchored RegExp with named groups. A plain
 * param matches one segment (`[^/]+`); a constraint is the caller's regex,
 * anchored as a whole, so `:id(\d+)` never matches `12abc`.
 */
import { AppError } from '@solobrand/core';

export type SegmentKind = 0 | 1 | 2; // static | constrained/mixed | plain param

export interface CompiledPath {
  readonly pattern: string;
  readonly regex: RegExp;
  readonly params: readonly string[];
  /** param → its own anchored constraint (for `url()`). */
  readonly constraints: Readonly<Record<string, RegExp>>;
  /** One kind per `/` segment: lower is more specific. */
  readonly specificity: readonly SegmentKind[];
  readonly tokens: readonly PathToken[];
}

export type PathToken = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'param'; readonly name: string; readonly constraint: string | null };

const IDENT_START = /[A-Za-z_]/;
const IDENT = /[A-Za-z0-9_]/;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function invalid(pattern: string, reason: string): AppError {
  return new AppError('internal', 'errors.route_pattern_invalid', { params: { pattern, reason } });
}

/** Joins a group prefix and a path into one normalized path (`/a` + `b/` → `/a/b`). */
export function joinPath(prefix: string, path: string): string {
  const joined = `/${prefix}/${path}`.replace(/\/{2,}/g, '/');
  return normalizePath(joined);
}

/** Strips the trailing slash (except for `/`); ensures a leading one. */
export function normalizePath(path: string): string {
  let p = path.startsWith('/') ? path : `/${path}`;
  while (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

export function tokenize(pattern: string): PathToken[] {
  const tokens: PathToken[] = [];
  let text = '';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i] as string;
    const nextCh = pattern[i + 1];
    if (ch === ':' && nextCh !== undefined && IDENT_START.test(nextCh)) {
      if (text) tokens.push({ kind: 'text', text });
      text = '';
      let j = i + 1;
      while (j < pattern.length && IDENT.test(pattern[j] as string)) j++;
      const name = pattern.slice(i + 1, j);
      let constraint: string | null = null;
      if (pattern[j] === '(') {
        let depth = 0;
        let k = j;
        for (; k < pattern.length; k++) {
          const c = pattern[k];
          if (c === '\\') {
            k++;
            continue;
          }
          if (c === '(') depth++;
          else if (c === ')') {
            depth--;
            if (depth === 0) break;
          }
        }
        if (depth !== 0) throw invalid(pattern, 'unbalanced_parenthesis');
        constraint = pattern.slice(j + 1, k);
        if (constraint === '') throw invalid(pattern, 'empty_constraint');
        j = k + 1;
      }
      tokens.push({ kind: 'param', name, constraint });
      i = j;
      continue;
    }
    text += ch;
    i++;
  }
  if (text) tokens.push({ kind: 'text', text });
  return tokens;
}

export function compilePath(rawPattern: string): CompiledPath {
  const pattern = normalizePath(rawPattern);
  const tokens = tokenize(pattern);
  const params: string[] = [];
  const constraints: Record<string, RegExp> = {};
  let source = '^';
  for (const t of tokens) {
    if (t.kind === 'text') {
      source += escapeRegex(t.text);
      continue;
    }
    if (params.includes(t.name)) throw invalid(pattern, `duplicate_param:${t.name}`);
    params.push(t.name);
    if (t.constraint !== null) {
      let anchored: RegExp;
      try {
        anchored = new RegExp(`^(?:${t.constraint})$`);
      } catch {
        throw invalid(pattern, `bad_constraint:${t.name}`);
      }
      constraints[t.name] = anchored;
      source += `(?<${t.name}>${t.constraint})`;
    } else {
      source += `(?<${t.name}>[^/]+)`;
    }
  }
  source += '$';
  let regex: RegExp;
  try {
    regex = new RegExp(source);
  } catch {
    throw invalid(pattern, 'bad_pattern');
  }
  return { pattern, regex, params, constraints, specificity: specificityOf(pattern), tokens };
}

function specificityOf(pattern: string): SegmentKind[] {
  return pattern
    .split('/')
    .slice(1)
    .map((segment): SegmentKind => {
      const ts = tokenize(segment);
      if (ts.every((t) => t.kind === 'text')) return 0;
      if (ts.length === 1 && ts[0]?.kind === 'param' && ts[0].constraint === null) return 2;
      return 1;
    });
}

/** Static beats constrained beats plain, segment by segment; longer wins a tie. */
export function compareSpecificity(a: readonly SegmentKind[], b: readonly SegmentKind[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) return d;
  }
  return b.length - a.length;
}

/** Matches a normalized pathname; params are URI-decoded. `null` when it does not match or decoding fails. */
export function matchPath(compiled: CompiledPath, pathname: string): Record<string, string> | null {
  const m = compiled.regex.exec(pathname);
  if (!m) return null;
  const out: Record<string, string> = {};
  for (const name of compiled.params) {
    const raw = m.groups?.[name];
    if (raw === undefined) return null;
    try {
      out[name] = decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  return out;
}

/** Fills a pattern's params; extra params become the query string. */
export function buildPath(compiled: CompiledPath, name: string, params: Readonly<Record<string, string | number>>): string {
  let path = '';
  const used = new Set<string>();
  for (const t of compiled.tokens) {
    if (t.kind === 'text') {
      path += t.text;
      continue;
    }
    const value = params[t.name];
    if (value === undefined) throw new AppError('internal', 'errors.route_param_missing', { params: { route: name, param: t.name } });
    const text = String(value);
    const constraint = compiled.constraints[t.name];
    if (text === '' || (constraint && !constraint.test(text))) {
      throw new AppError('internal', 'errors.route_param_invalid', { params: { route: name, param: t.name } });
    }
    used.add(t.name);
    if (constraint && text.includes('/')) {
      // A catch-all value keeps its slashes, but never an empty segment: '/evil.com' after a
      // leading '/' would make '//evil.com', a protocol-relative URL to another host (AUD-38).
      const segments = text.split('/');
      if (segments.some((s) => s === '')) throw new AppError('internal', 'errors.route_param_invalid', { params: { route: name, param: t.name } });
      path += segments.map(encodeURIComponent).join('/');
    } else {
      path += encodeURIComponent(text);
    }
  }
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (!used.has(k)) query.append(k, String(v));
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}
