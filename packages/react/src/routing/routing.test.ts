import { describe, expect, it } from 'vitest';
import { intendedPath, safeRedirect } from './index.js';

describe('safeRedirect — no open redirect after login', () => {
  it('accepts in-app paths', () => {
    expect(safeRedirect('/billing?tab=2#top')).toBe('/billing?tab=2#top');
    expect(safeRedirect('/')).toBe('/');
  });

  it.each(['//evil.test', '/\\evil.test', 'https://evil.test', 'javascript:alert(1)', 'billing', '', '/a\\b', '/a\nb', '/\u0000x', 42, null, undefined])(
    'refuses %j',
    (bad) => {
      expect(safeRedirect(bad)).toBeNull();
    },
  );
});

describe('intendedPath', () => {
  it('reads state.from (a location or a string)', () => {
    expect(intendedPath({ state: { from: { pathname: '/a', search: '?b=1', hash: '#c' } } })).toBe('/a?b=1#c');
    expect(intendedPath({ state: { from: { pathname: '/a', search: 3 } } })).toBe('/a');
    expect(intendedPath({ state: { from: '/x' } })).toBe('/x');
  });

  it('ignores anything else', () => {
    expect(intendedPath({ state: null })).toBeNull();
    expect(intendedPath({ state: 'from' })).toBeNull();
    expect(intendedPath({ state: { from: { pathname: '//evil.test' } } })).toBeNull();
    expect(intendedPath({ state: { from: { pathname: 7 } } })).toBeNull();
    expect(intendedPath({ state: { from: null } })).toBeNull();
  });
});
