import { describe, expect, it } from 'vitest';
import { compareVersions, isRange, isVersion, parseVersion, satisfies } from './semver.js';

describe('semver', () => {
  it.each([
    ['1.2.3', '^1.0.0', true],
    ['2.0.0', '^1.0.0', false],
    ['0.2.5', '^0.2.0', true],
    ['0.3.0', '^0.2.0', false],
    ['0.0.3', '^0.0.3', true],
    ['0.0.4', '^0.0.3', false],
    ['0.9.0', '^0', true],
    ['1.0.0', '^0', false],
    ['0.2.9', '^0.2', true],
    ['1.5.0', '^1', true],
    ['1.2.9', '~1.2.0', true],
    ['1.3.0', '~1.2.0', false],
    ['1.9.0', '~1', true],
    ['1.2.3', '1.2.3', true],
    ['1.2.4', '=1.2.3', false],
    ['1.2.9', '1.2', true],
    ['1.3.0', '1.2', false],
    ['1.9.9', '1', true],
    ['5.0.0', '>=1.2.3', true],
    ['1.5.0', '>=1.0.0 <2.0.0', true],
    ['2.0.0', '>=1.0.0 <2.0.0', false],
    ['9.9.9', '*', true],
    ['1.1.0-beta.1', '^1.0.0', false],
    ['1.1.0-beta.2', '^1.1.0-beta.1', true],
    ['1.1.0-alpha', '>=1.1.0-beta', false],
    ['nope', '^1', false],
    ['1.0.0', 'latest', false],
  ])('%s in %s → %s', (version, range, expected) => {
    expect(satisfies(version, range)).toBe(expected);
  });

  it('validates', () => {
    expect(isVersion('1.0.0+build.5')).toBe(true);
    expect(isVersion('1.0')).toBe(false);
    expect(isRange('^1.2 <2')).toBe(true);
    expect(isRange('   ')).toBe(false);
    expect(isRange('1.x')).toBe(false);
  });

  it('orders prereleases like npm', () => {
    const v = (s: string) => parseVersion(s) ?? (() => { throw new Error(s); })();
    expect(compareVersions(v('1.0.0-alpha'), v('1.0.0'))).toBe(-1);
    expect(compareVersions(v('1.0.0'), v('1.0.0-alpha'))).toBe(1);
    expect(compareVersions(v('1.0.0-alpha.1'), v('1.0.0-alpha.beta'))).toBe(-1);
    expect(compareVersions(v('1.0.0-beta'), v('1.0.0-alpha'))).toBe(1);
    expect(compareVersions(v('1.0.0-alpha'), v('1.0.0-alpha.1'))).toBe(-1);
    expect(compareVersions(v('1.0.0-alpha.1'), v('1.0.0-alpha'))).toBe(1);
    expect(compareVersions(v('1.0.0-2'), v('1.0.0-10'))).toBe(-1);
    expect(compareVersions(v('1.0.0-a'), v('1.0.0-1'))).toBe(1);
    expect(compareVersions(v('1.0.0-rc'), v('1.0.0-rc'))).toBe(0);
    expect(compareVersions(v('1.0.0'), v('1.0.0'))).toBe(0);
    expect(compareVersions(v('2.0.0'), v('1.9.9'))).toBe(1);
  });
});

describe('comparators', () => {
  it.each([
    ['1.0.1', '>1.0.0', true],
    ['1.0.0', '>1.0.0', false],
    ['1.0.0', '<=1.0.0', true],
    ['1.0.1', '<=1.0.0', false],
    ['0.9.0', '<1', true],
  ])('%s in %s → %s', (version, range, expected) => {
    expect(satisfies(version, range)).toBe(expected);
  });
});
