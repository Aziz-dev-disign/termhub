/**
 * Agent Intelligence phase 3 — CLI version comparison (semver precedence).
 * `2.1.345`, `v2.1.345`, `0.174.0-alpha.17`; build metadata (`+…`) ignored.
 */

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NUMERIC = /^\d+$/;

interface Parsed {
  core: [string, string, string];
  prerelease: string[];
}

function parse(value: string): Parsed | null {
  if (typeof value !== 'string' || value.length > 200) return null;
  const match = VERSION.exec(value.trim());
  if (!match) return null;
  return {
    core: [match[1] ?? '0', match[2] ?? '0', match[3] ?? '0'],
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

type Order = -1 | 0 | 1;

/** Numeric comparison of digit strings of any length (no Number overflow). */
function compareDigits(a: string, b: string): Order {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  if (x.length !== y.length) return x.length < y.length ? -1 : 1;
  return x === y ? 0 : x < y ? -1 : 1;
}

function compareIdentifier(a: string, b: string): Order {
  const aNum = NUMERIC.test(a);
  const bNum = NUMERIC.test(b);
  if (aNum && bNum) return compareDigits(a, b);
  // Numeric identifiers have lower precedence than alphanumeric ones.
  if (aNum !== bNum) return aNum ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/**
 * Semver order: -1 if a < b, 0 if equal, 1 if a > b; null if either is not a
 * version. A prerelease sorts before its release.
 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i += 1) {
    const order = compareDigits(x.core[i] ?? '0', y.core[i] ?? '0');
    if (order !== 0) return order;
  }
  if (x.prerelease.length === 0 || y.prerelease.length === 0) {
    if (x.prerelease.length === y.prerelease.length) return 0;
    return x.prerelease.length === 0 ? 1 : -1;
  }
  const length = Math.max(x.prerelease.length, y.prerelease.length);
  for (let i = 0; i < length; i += 1) {
    const left = x.prerelease[i];
    const right = y.prerelease[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const order = compareIdentifier(left, right);
    if (order !== 0) return order;
  }
  return 0;
}
