/** Three-way merge by lines (P24-180). */
import { describe, expect, it } from 'vitest';
import { merge3 } from './merge.js';

const L = (...xs: string[]): string => `${xs.join('\n')}\n`;

describe('merge3', () => {
  it('only the framework changed: takes it; only the app changed: keeps it', () => {
    const base = L('a', 'b', 'c');
    expect(merge3(base, base, L('a', 'B', 'c'))).toEqual({ clean: true, text: L('a', 'B', 'c'), conflicts: 0 });
    expect(merge3(base, L('a', 'b2', 'c'), base)).toEqual({ clean: true, text: L('a', 'b2', 'c'), conflicts: 0 });
  });

  it('changes in different places merge; the same change on both sides is taken once', () => {
    const base = L('import x;', '', 'one', 'two', 'three', 'four');
    const ours = L('import x;', '', 'one (app)', 'two', 'three', 'four');
    const theirs = L('import x;', 'import y;', '', 'one', 'two', 'three', 'four (fw)');
    expect(merge3(base, ours, theirs)).toEqual({ clean: true, text: L('import x;', 'import y;', '', 'one (app)', 'two', 'three', 'four (fw)'), conflicts: 0 });
    expect(merge3(base, L('x', 'b', 'c'), L('x', 'b', 'c')).text).toBe(L('x', 'b', 'c'));
  });

  it('different changes to the same lines: a conflict with markers, both sides and the base', () => {
    const r = merge3(L('a', 'b', 'c'), L('a', 'mine', 'c'), L('a', 'theirs', 'c'));
    expect(r.clean).toBe(false);
    expect(r.conflicts).toBe(1);
    expect(r.text).toBe(L('a', '<<<<<<< app', 'mine', '||||||| base', 'b', '=======', 'theirs', '>>>>>>> framework', 'c'));
  });

  it('insertions at the ends, deletions, CRLF read as LF', () => {
    const base = L('a', 'b', 'c');
    expect(merge3(base, L('top', 'a', 'b', 'c'), L('a', 'b', 'c', 'bottom')).text).toBe(L('top', 'a', 'b', 'c', 'bottom'));
    expect(merge3(base, L('a', 'c'), L('a', 'b', 'c', 'd')).text).toBe(L('a', 'c', 'd'));
    expect(merge3(base.replace(/\n/g, '\r\n'), L('a', 'B', 'c'), base).text).toBe(L('a', 'B', 'c'));
    expect(merge3('', '', 'x\n').text).toBe('x\n');
  });
});
