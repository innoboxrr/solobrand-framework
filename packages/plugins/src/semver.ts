/**
 * Just enough semver for plugin compatibility: versions `x.y.z[-pre]` and the ranges a
 * manifest may write — `*`, an exact `1.2.3`, `^1.2.3`, `~1.2.3`, `>=`/`>`/`<`/`<=1.2.3`, a partial
 * `1` / `1.2` (that line) and `^0.2` / `~1.2` shorthands. Several comparators separated by a
 * space must all hold (`>=1.2.0 <2.0.0`); `||` is not part of the contract.
 */
export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: readonly (string | number)[];
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(v: string): Version | null {
  const m = VERSION.exec(v.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] === undefined ? [] : m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)),
  };
}

export function isVersion(v: string): boolean {
  return parseVersion(v) !== null;
}

/** -1, 0 or 1. Both must be valid versions. */
export function compareVersions(x: Version, y: Version): number {
  for (const k of ['major', 'minor', 'patch'] as const) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  if (x.pre.length === 0 || y.pre.length === 0) return x.pre.length === y.pre.length ? 0 : x.pre.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

type Op = '>=' | '>' | '<' | '<=' | '=';
interface Comparator {
  readonly op: Op;
  readonly v: Version;
}

const PARTIAL = /^(\d+)(?:\.(\d+))?(?:\.(\d+)(?:-([0-9A-Za-z.-]+))?)?$/;

function v(major: number, minor: number, patch: number, pre: readonly (string | number)[] = []): Version {
  return { major, minor, patch, pre };
}

/** One comparator token → the half-open interval it means. `null` = not a valid token. */
function comparators(token: string): Comparator[] | null {
  if (token === '*' || token === 'x') return [];
  const op = /^(\^|~|>=|<=|>|<|=)?(.*)$/.exec(token);
  const prefix = op?.[1] ?? '';
  const m = PARTIAL.exec(op?.[2] ?? '');
  if (!m) return null;
  const major = Number(m[1]);
  const minor = m[2] === undefined ? null : Number(m[2]);
  const patch = m[3] === undefined ? null : Number(m[3]);
  const pre = m[4] === undefined ? [] : m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  const low = v(major, minor ?? 0, patch ?? 0, pre);
  if (prefix === '>=' || prefix === '>' || prefix === '<' || prefix === '<=') return [{ op: prefix, v: low }];
  if (prefix === '^') {
    // ^1.2.3 → <2.0.0; ^0.2.3 → <0.3.0; ^0.0.3 → <0.0.4; ^0 → <1.0.0; ^0.2 → <0.3.0
    let high: Version;
    if (major > 0 || minor === null) high = v(major + 1, 0, 0);
    else if (minor > 0 || patch === null) high = v(major, minor + 1, 0);
    else high = v(major, minor, patch + 1);
    return [{ op: '>=', v: low }, { op: '<', v: high }];
  }
  if (prefix === '~') {
    const high = minor === null ? v(major + 1, 0, 0) : v(major, minor + 1, 0);
    return [{ op: '>=', v: low }, { op: '<', v: high }];
  }
  // bare or `=`: a full version is exact; a partial one is its whole line
  if (minor === null) return [{ op: '>=', v: low }, { op: '<', v: v(major + 1, 0, 0) }];
  if (patch === null) return [{ op: '>=', v: low }, { op: '<', v: v(major, minor + 1, 0) }];
  return [{ op: '=', v: low }];
}

/** The comparators of a range, or `null` when it is not one this contract accepts. */
function parseRange(range: string): Comparator[] | null {
  const tokens = range.trim().split(/\s+/).filter((t) => t !== '');
  if (tokens.length === 0) return null;
  const out: Comparator[] = [];
  for (const t of tokens) {
    const c = comparators(t);
    if (c === null) return null;
    out.push(...c);
  }
  return out;
}

export function isRange(range: string): boolean {
  return parseRange(range) !== null;
}

/**
 * Does `version` fall in `range`? A prerelease only satisfies a range that names a
 * prerelease of the same major.minor.patch (like npm): `^1.0.0` never picks `1.1.0-beta`.
 */
export function satisfies(version: string, range: string): boolean {
  const ver = parseVersion(version);
  const cs = parseRange(range);
  if (ver === null || cs === null) return false;
  if (ver.pre.length > 0) {
    const named = cs.some((c) => c.v.pre.length > 0 && c.v.major === ver.major && c.v.minor === ver.minor && c.v.patch === ver.patch);
    if (!named) return false;
  }
  return cs.every((c) => {
    const cmp = compareVersions(ver, c.v);
    if (c.op === '>=') return cmp >= 0;
    if (c.op === '>') return cmp > 0;
    if (c.op === '<') return cmp < 0;
    if (c.op === '<=') return cmp <= 0;
    return cmp === 0;
  });
}
