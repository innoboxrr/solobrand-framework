import { describe, expect, it } from 'vitest';
import { emptyHuecos, huecoBodies, restoreHuecos, scanHuecos } from './huecos.js';

const file = ['a', '  // @hueco one', '  x();', '  // @fin-hueco', '{/* @hueco jsx.slot */}', '<b/>', '{/* @fin-hueco */}', '# @hueco sh', '# @fin-hueco', 'z'].join('\n');

describe('huecos', () => {
  it('finds huecos in //, JSX and # comments, with their lines', () => {
    const s = scanHuecos(file);
    expect(s.problems).toEqual([]);
    expect(s.huecos.map((h) => [h.name, h.line, h.lines])).toEqual([
      ['one', 2, ['  x();']],
      ['jsx.slot', 5, ['<b/>']],
      ['sh', 8, []],
    ]);
  });

  it('empties bodies but keeps markers', () => {
    expect(emptyHuecos(file)).toBe(['a', '  // @hueco one', '  // @fin-hueco', '{/* @hueco jsx.slot */}', '{/* @fin-hueco */}', '# @hueco sh', '# @fin-hueco', 'z'].join('\n'));
  });

  it('restores bodies by name, byte for byte (blank lines included)', () => {
    const saved = new Map([['one', ['', '  y();', '']], ['sh', []]]);
    const { text, restored } = restoreHuecos(file, saved);
    expect(restored).toEqual(['one', 'sh']);
    expect(huecoBodies(text).get('one')).toEqual(['', '  y();', '']);
    expect(restoreHuecos(text, huecoBodies(text)).text).toBe(text);
  });

  it('reports unbalanced, nested and duplicate markers', () => {
    expect(scanHuecos('// @hueco a\nx').problems).toEqual([{ line: 1, kind: 'unclosed', name: 'a' }]);
    expect(scanHuecos('x\n// @fin-hueco').problems).toEqual([{ line: 2, kind: 'unopened' }]);
    expect(scanHuecos('// @hueco a\n// @hueco b\n// @fin-hueco').problems).toEqual([{ line: 2, kind: 'nested', name: 'b' }]);
    expect(scanHuecos('// @hueco a\n// @fin-hueco\n// @hueco a\n// @fin-hueco').problems).toEqual([{ line: 3, kind: 'duplicate', name: 'a' }]);
  });

  it('AUD-39: CRLF reads as LF — bodies carry no \\r, emptying and mapping give LF text', () => {
    const crlf = file.replace(/\n/g, '\r\n');
    expect(scanHuecos(crlf).huecos.map((h) => h.lines)).toEqual(scanHuecos(file).huecos.map((h) => h.lines));
    expect(huecoBodies(crlf).get('one')).toEqual(['  x();']);
    expect(emptyHuecos(crlf)).toBe(emptyHuecos(file));
    expect(restoreHuecos(file, huecoBodies(crlf)).text).toBe(file);
  });

  it('a marker must be a whole comment line, not text inside code', () => {
    expect(scanHuecos("const s = '// @hueco x';\n").huecos).toEqual([]);
  });
});
