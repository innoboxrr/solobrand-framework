import { describe, expect, it } from 'vitest';
import { buildPath, compareSpecificity, compilePath, joinPath, matchPath, normalizePath } from './path.js';

describe('path patterns', () => {
  it('normalizes and joins', () => {
    expect(normalizePath('a/b/')).toBe('/a/b');
    expect(normalizePath('/')).toBe('/');
    expect(joinPath('/api/', '/bookings/')).toBe('/api/bookings');
    expect(joinPath('', '')).toBe('/');
  });

  it('matches params and decodes them', () => {
    const p = compilePath('/bookings/:id/notes/:note');
    expect(matchPath(p, '/bookings/7/notes/a%20b')).toEqual({ id: '7', note: 'a b' });
    expect(matchPath(p, '/bookings/7/notes')).toBeNull();
    expect(matchPath(p, '/bookings/7/notes/x/y')).toBeNull();
  });

  it('a plain param never spans a slash, even encoded slashes stay inside one segment', () => {
    const p = compilePath('/files/:name');
    expect(matchPath(p, '/files/a/b')).toBeNull();
    expect(matchPath(p, '/files/a%2Fb')).toEqual({ name: 'a/b' });
  });

  it('anchors constraints as a whole', () => {
    const p = compilePath('/bookings/:id(\\d+)');
    expect(matchPath(p, '/bookings/12')).toEqual({ id: '12' });
    expect(matchPath(p, '/bookings/12abc')).toBeNull();
    expect(matchPath(p, '/bookings/abc')).toBeNull();
    const alt = compilePath('/x/:kind(a|b)');
    expect(matchPath(alt, '/x/a')).toEqual({ kind: 'a' });
    expect(matchPath(alt, '/x/ab')).toBeNull();
  });

  it('supports nested parentheses and escapes in constraints', () => {
    const p = compilePath('/v/:code((?:ab)+\\))');
    expect(matchPath(p, '/v/abab)')).toEqual({ code: 'abab)' });
  });

  it('escapes regex metacharacters in static text', () => {
    const p = compilePath('/a.b/:id');
    expect(matchPath(p, '/a.b/1')).toEqual({ id: '1' });
    expect(matchPath(p, '/axb/1')).toBeNull();
  });

  it('rejects malformed URI escapes as no match', () => {
    expect(matchPath(compilePath('/q/:x'), '/q/%E0%A4%A')).toBeNull();
  });

  it('rejects bad patterns at registration', () => {
    expect(() => compilePath('/a/:id/:id')).toThrow();
    expect(() => compilePath('/a/:id(\\d+')).toThrow();
    expect(() => compilePath('/a/:id()')).toThrow();
    expect(() => compilePath('/a/:id([)')).toThrow();
  });

  it('ranks static over constrained over plain', () => {
    const s = compilePath('/r/create').specificity;
    const c = compilePath('/r/:id(\\d+)').specificity;
    const p = compilePath('/r/:id').specificity;
    expect(compareSpecificity(s, c)).toBeLessThan(0);
    expect(compareSpecificity(c, p)).toBeLessThan(0);
  });

  it('builds paths, encodes values, checks constraints, appends extras as query', () => {
    const p = compilePath('/bookings/:id(\\d+)/:slug');
    expect(buildPath(p, 'r', { id: 5, slug: 'a b/c', page: 2 })).toBe('/bookings/5/a%20b%2Fc?page=2');
    expect(() => buildPath(p, 'r', { slug: 'x' })).toThrow();
    expect(() => buildPath(p, 'r', { id: 'abc', slug: 'x' })).toThrow();
    expect(() => buildPath(p, 'r', { id: 1, slug: '' })).toThrow();
  });
});

describe('AUD-38: buildPath never produces a protocol-relative path', () => {
  it('a catch-all value with an empty segment is refused', () => {
    const p = compilePath('/:rest(.+)');
    expect(() => buildPath(p, 'r', { rest: '/evil.com' })).toThrow();
    expect(() => buildPath(p, 'r', { rest: '/evil.com/x' })).toThrow();
    expect(() => buildPath(compilePath('/files/:rest(.+)'), 'r', { rest: 'a//b' })).toThrow();
    expect(() => buildPath(compilePath('/files/:rest(.+)'), 'r', { rest: 'a/' })).toThrow();
  });

  it('ordinary catch-all values keep their slashes', () => {
    expect(buildPath(compilePath('/files/:rest(.+)'), 'r', { rest: 'a b/c' })).toBe('/files/a%20b/c');
    expect(buildPath(compilePath('/:rest(.+)'), 'r', { rest: 'docs/intro' })).toBe('/docs/intro');
  });
});
