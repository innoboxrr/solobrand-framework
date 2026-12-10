/**
 * Three-way merge by lines (P24-180): an adopted file is the app's, but the framework still changes
 * what it generates; `sb generate`/`sb upgrade` merge the framework's change (base → theirs) into the
 * app's text (base → ours), like diff3. Lines both sides left alone, and changes only one side made,
 * merge by themselves; the same change on both sides is taken once; different changes to the same
 * lines are a conflict, written with markers for a person to resolve.
 */

export interface MergeResult {
  readonly clean: boolean;
  /** The merged text; with conflict markers when not clean. LF line endings. */
  readonly text: string;
  readonly conflicts: number;
}

export const CONFLICT_MARKERS = { ours: '<<<<<<< app', base: '||||||| base', sep: '=======', theirs: '>>>>>>> framework' } as const;

/** For each line of `a`, the index of the line of `b` it is matched to by a longest common subsequence, or -1. */
function lcsMatch(a: readonly string[], b: readonly string[]): number[] {
  const n = a.length;
  const m = b.length;
  // Trim the common head and tail first: generated files differ in few places.
  let head = 0;
  while (head < n && head < m && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < n - head && tail < m - head && a[n - 1 - tail] === b[m - 1 - tail]) tail++;
  const match = new Array<number>(n).fill(-1);
  for (let i = 0; i < head; i++) match[i] = i;
  for (let i = 0; i < tail; i++) match[n - 1 - i] = m - 1 - i;
  const an = n - head - tail;
  const bm = m - head - tail;
  if (an === 0 || bm === 0) return match;
  // Classic DP over the middle (rows of an+1 × bm+1).
  const w = bm + 1;
  const dp = new Uint32Array((an + 1) * w);
  for (let i = an - 1; i >= 0; i--) {
    for (let j = bm - 1; j >= 0; j--) {
      dp[i * w + j] = a[head + i] === b[head + j] ? (dp[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(dp[(i + 1) * w + j] ?? 0, dp[i * w + j + 1] ?? 0);
    }
  }
  let i = 0;
  let j = 0;
  while (i < an && j < bm) {
    if (a[head + i] === b[head + j]) {
      match[head + i] = head + j;
      i++;
      j++;
    } else if ((dp[(i + 1) * w + j] ?? 0) >= (dp[i * w + j + 1] ?? 0)) i++;
    else j++;
  }
  return match;
}

const same = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((l, i) => l === y[i]);

/** Splits LF text into lines; a final newline does not add an empty line. */
function lines(text: string): { lines: string[]; eol: boolean } {
  const lf = text.replace(/\r\n/g, '\n');
  const eol = lf.endsWith('\n');
  const body = eol ? lf.slice(0, -1) : lf;
  return { lines: body === '' && !eol ? [] : body.split('\n'), eol };
}

/** Merges `ours` (the app's) and `theirs` (the framework's new text), both changed from `base`. */
export function merge3(base: string, ours: string, theirs: string): MergeResult {
  const B = lines(base);
  const O = lines(ours);
  const T = lines(theirs);
  const mo = lcsMatch(B.lines, O.lines);
  const mt = lcsMatch(B.lines, T.lines);
  const out: string[] = [];
  let conflicts = 0;
  let i = 0;
  let o = 0;
  let t = 0;
  const chunk = (bEnd: number, oEnd: number, tEnd: number): void => {
    const b = B.lines.slice(i, bEnd);
    const x = O.lines.slice(o, oEnd);
    const y = T.lines.slice(t, tEnd);
    if (same(x, b)) out.push(...y);
    else if (same(y, b) || same(x, y)) out.push(...x);
    else {
      conflicts++;
      out.push(CONFLICT_MARKERS.ours, ...x, CONFLICT_MARKERS.base, ...b, CONFLICT_MARKERS.sep, ...y, CONFLICT_MARKERS.theirs);
    }
  };
  for (let k = 0; k < B.lines.length; k++) {
    const ko = mo[k] ?? -1;
    const kt = mt[k] ?? -1;
    // A base line both sides kept, in order: everything before it is one chunk.
    if (ko < o || kt < t) continue;
    chunk(k, ko, kt);
    out.push(B.lines[k] ?? '');
    i = k + 1;
    o = ko + 1;
    t = kt + 1;
  }
  chunk(B.lines.length, O.lines.length, T.lines.length);
  // The final newline follows the app's file unless the framework changed it and the app did not.
  const eol = O.eol === B.eol ? T.eol : O.eol;
  const text = out.join('\n') + (eol && out.length > 0 ? '\n' : '');
  return { clean: conflicts === 0, text, conflicts };
}
