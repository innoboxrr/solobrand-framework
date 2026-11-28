/**
 * Huecos: the only places where an app writes code inside a generated file.
 *
 *   // @hueco store.handle
 *   ...the app's code...
 *   // @fin-hueco
 *
 * Markers are whole lines. Besides `//` they may be written as `/* … *\/`,
 * `{/* … *\/}` (JSX), `#` or `<!-- … -->`, so every kind of generated file can
 * carry them. Names are `[A-Za-z0-9_.:-]+`, unique within a file.
 */

const LEAD = String.raw`^[ \t]*(?:\/\/|\{\/\*|\/\*|#|<!--)[ \t]*`;
const OPEN = new RegExp(`${LEAD}@hueco[ \\t]+([A-Za-z0-9_.:-]+)`);
const CLOSE = new RegExp(`${LEAD}@fin-hueco\\b`);

export interface Hueco {
  readonly name: string;
  /** Lines between the markers, joined with `\n` (no trailing newline). */
  readonly body: string;
  /** The same body as lines (an empty hueco has none). */
  readonly lines: readonly string[];
  /** 1-based line of the opening marker. */
  readonly line: number;
}

export interface HuecoProblem {
  readonly line: number;
  readonly kind: 'unclosed' | 'unopened' | 'nested' | 'duplicate';
  readonly name?: string;
}

export interface HuecoScan {
  readonly huecos: readonly Hueco[];
  readonly problems: readonly HuecoProblem[];
}

/** `\r\n` → `\n` (AUD-39): Git for Windows with `autocrlf=true` checks generated files out with CRLF. */
export function toLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** Lines of a text, `\r\n` read as `\n`: bodies, scans and hashes never carry a stray `\r`. */
export function splitLines(text: string): string[] {
  return toLf(text).split('\n');
}

/** Finds every hueco and every unbalanced marker. Never throws. */
export function scanHuecos(text: string): HuecoScan {
  const lines = splitLines(text);
  const huecos: Hueco[] = [];
  const problems: HuecoProblem[] = [];
  const names = new Set<string>();
  let open = null as { name: string; line: number; start: number } | null;
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').replace(/\r$/, '');
    const o = OPEN.exec(line);
    if (o) {
      const name = o[1] ?? '';
      if (open) problems.push({ line: i + 1, kind: 'nested', name });
      open = { name, line: i + 1, start: i + 1 };
      continue;
    }
    if (CLOSE.test(line)) {
      if (!open) {
        problems.push({ line: i + 1, kind: 'unopened' });
        continue;
      }
      if (names.has(open.name)) problems.push({ line: open.line, kind: 'duplicate', name: open.name });
      names.add(open.name);
      const bodyLines = lines.slice(open.start, i);
      huecos.push({ name: open.name, body: bodyLines.join('\n'), lines: bodyLines, line: open.line });
      open = null;
    }
  }
  if (open) problems.push({ line: open.line, kind: 'unclosed', name: open.name });
  return { huecos, problems };
}

/**
 * Rewrites every well-formed hueco's body. `body(name, current)` returns the
 * new body lines, or `undefined` to keep the current ones. Unbalanced markers
 * are left as they are.
 */
export function mapHuecos(text: string, body: (name: string, current: readonly string[]) => readonly string[] | undefined): string {
  const lines = splitLines(text);
  const bare = (k: number): string => (lines[k] ?? '').replace(/\r$/, '');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const o = OPEN.exec(bare(i));
    if (o) {
      let j = i + 1;
      while (j < lines.length && !CLOSE.test(bare(j)) && !OPEN.test(bare(j))) j++;
      if (j < lines.length && CLOSE.test(bare(j))) {
        const current = lines.slice(i + 1, j);
        out.push(lines[i] ?? '', ...(body(o[1] ?? '', current) ?? current), lines[j] ?? '');
        i = j + 1;
        continue;
      }
    }
    out.push(lines[i] ?? '');
    i++;
  }
  return out.join('\n');
}

/** The file with every hueco body removed (markers kept): what the manifest hashes. */
export function emptyHuecos(text: string): string {
  return mapHuecos(text, () => []);
}

/** Puts saved bodies back by name. Returns the text and the names that were restored. */
export function restoreHuecos(text: string, saved: ReadonlyMap<string, readonly string[]>): { text: string; restored: string[] } {
  const restored: string[] = [];
  const next = mapHuecos(text, (name) => {
    const lines = saved.get(name);
    if (lines === undefined) return undefined;
    restored.push(name);
    return lines;
  });
  return { text: next, restored };
}

/** name → body lines of every well-formed hueco (first wins on duplicates). */
export function huecoBodies(text: string): Map<string, readonly string[]> {
  const map = new Map<string, readonly string[]>();
  for (const h of scanHuecos(text).huecos) if (!map.has(h.name)) map.set(h.name, h.lines);
  return map;
}
