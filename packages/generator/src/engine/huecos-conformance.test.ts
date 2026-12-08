/**
 * The conformance vectors of the hueco markers (P24-121/122): `conformance/huecos.json`, published
 * with @solobrand/generator, so another reader (SoloBrand's PHP preview) can prove it reads huecos
 * exactly as the framework does. This test computes every vector with `scanHuecos` and fails if the
 * file drifts; `UPDATE_CONFORMANCE=1 npx vitest run …` rewrites it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../manifest/manifest.js';
import { emptyHuecos, scanHuecos } from './huecos.js';

const FILE = fileURLToPath(new URL('../../conformance/huecos.json', import.meta.url));

const CASES: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'empty file', text: '' },
  { name: 'no huecos', text: 'export const x = 1;\n' },
  { name: 'line comment, empty body', text: 'a\n  // @hueco store.handle\n  // @fin-hueco\nb\n' },
  { name: 'line comment, body', text: 'f() {\n    // @hueco store.handle\n    const x = 1;\n\n    return x;\n    // @fin-hueco\n}\n' },
  { name: 'block comment', text: '/* @hueco a */\nbody\n/* @fin-hueco */\n' },
  { name: 'jsx comment', text: '<div>\n  {/* @hueco page.body */}\n  <p>hi</p>\n  {/* @fin-hueco */}\n</div>\n' },
  { name: 'hash comment', text: '# @hueco env\nKEY=1\n# @fin-hueco\n' },
  { name: 'html comment', text: '<!-- @hueco head -->\n<meta>\n<!-- @fin-hueco -->\n' },
  { name: 'crlf line endings', text: '// @hueco a\r\nx\r\n// @fin-hueco\r\n' },
  { name: 'tabs before the marker', text: '\t\t// @hueco a\n\t\tx\n\t\t// @fin-hueco\n' },
  { name: 'name characters', text: '// @hueco a.b_c:d-E9\n// @fin-hueco\n' },
  { name: 'name stops at the first other character', text: '// @hueco a/b more words\nx\n// @fin-hueco trailing text\n' },
  { name: 'two huecos', text: '// @hueco one\n1\n// @fin-hueco\nmid\n// @hueco two\n2\n// @fin-hueco\n' },
  { name: 'not a marker: code before the comment', text: "const s = '// @hueco a';\nconst t = '// @fin-hueco';\n" },
  { name: 'not a marker: no comment', text: '@hueco a\nx\n@fin-hueco\n' },
  { name: 'not a marker: inside a string after code', text: 'x(); // @hueco a\ny\n// @fin-hueco\n' },
  { name: 'marker with no name is not an opening', text: '// @hueco\nx\n// @fin-hueco\n' },
  { name: 'unclosed', text: '// @hueco a\nx\n' },
  { name: 'unopened', text: 'x\n// @fin-hueco\n' },
  { name: 'nested', text: '// @hueco a\n// @hueco b\nx\n// @fin-hueco\n// @fin-hueco\n' },
  { name: 'duplicate name', text: '// @hueco a\n1\n// @fin-hueco\n// @hueco a\n2\n// @fin-hueco\n' },
  { name: 'fin-hueco needs a word boundary', text: '// @hueco a\n// @fin-huecos\nx\n// @fin-hueco\n' },
  { name: 'a marker in the last line without newline', text: '// @hueco a\nx\n// @fin-hueco' },
];

async function vector(c: { name: string; text: string }) {
  const scan = scanHuecos(c.text);
  return {
    name: c.name,
    text: c.text,
    huecos: await Promise.all(scan.huecos.map(async (h) => ({ name: h.name, line: h.line, body: h.body, sha256: await sha256(h.body) }))),
    problems: scan.problems.map((p) => ({ line: p.line, kind: p.kind, ...(p.name !== undefined ? { name: p.name } : {}) })),
    // What the manifest hashes: the file with every well-formed hueco emptied.
    skeleton: emptyHuecos(c.text),
  };
}

async function expected(): Promise<string> {
  const vectors = [];
  for (const c of CASES) vectors.push(await vector(c));
  const doc = {
    contract: 'huecos@1',
    about:
      'Conformance vectors of the hueco markers of @solobrand/generator. For each text: the well-formed huecos (name, 1-based line of the opening marker, body = lines between the markers joined with \\n, CRLF read as LF; sha256 hex of the body), the marker problems, and the skeleton (every hueco body removed, markers kept) the manifest hashes. A reader of huecos must give exactly these.',
    vectors,
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

describe('conformance/huecos.json', () => {
  it('is exactly what scanHuecos says (UPDATE_CONFORMANCE=1 rewrites it)', async () => {
    const want = await expected();
    if (process.env['UPDATE_CONFORMANCE'] === '1') writeFileSync(FILE, want);
    expect(readFileSync(FILE, 'utf8')).toBe(want);
  });
});
