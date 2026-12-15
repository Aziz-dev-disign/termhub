import { describe, expect, it } from 'vitest';
import { compareVersions } from '../src/commands';

describe('compareVersions', () => {
  it('orders releases numerically', () => {
    expect(compareVersions('2.1.345', '2.1.345')).toBe(0);
    expect(compareVersions('2.1.9', '2.1.10')).toBe(-1);
    expect(compareVersions('2.10.0', '2.9.99')).toBe(1);
    expect(compareVersions('10.0.0', '9.0.0')).toBe(1);
    expect(compareVersions('99999999999999999999.0.0', '99999999999999999998.0.0')).toBe(1);
  });

  it('a prerelease sorts before its release; numeric ids numerically', () => {
    expect(compareVersions('0.174.0-alpha.17', '0.174.0-alpha.18')).toBe(-1);
    expect(compareVersions('0.174.0-alpha.18', '0.174.0')).toBe(-1);
    expect(compareVersions('0.174.0', '0.174.0-alpha.17')).toBe(1);
    expect(compareVersions('0.174.0-alpha.9', '0.174.0-alpha.10')).toBe(-1);
    expect(compareVersions('0.174.0-alpha.17', '0.173.9')).toBe(1);
    expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1);
    expect(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.beta')).toBe(-1);
    expect(compareVersions('1.0.0-beta', '1.0.0-alpha')).toBe(1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0-rc.1')).toBe(0);
  });

  it('accepts a leading "v" and ignores build metadata', () => {
    expect(compareVersions('v2.1.111', '2.1.111')).toBe(0);
    expect(compareVersions('1.0.0+build.5', '1.0.0')).toBe(0);
  });

  it('invalid versions → null', () => {
    for (const bad of ['', 'latest', '2.1', '2.1.x', '1.0.0-', 'v', '1.0.0 beta', 'x1.0.0']) {
      expect(compareVersions(bad, '1.0.0')).toBeNull();
      expect(compareVersions('1.0.0', bad)).toBeNull();
    }
  });
});
