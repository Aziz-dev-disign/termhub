import { describe, expect, it } from 'vitest';

import { findPathMatches } from './terminal-path-links';

const paths = (text: string): string[] => findPathMatches(text).map((m) => m.path);

describe('findPathMatches', () => {
  it('finds an absolute path with its exact range', () => {
    const text = 'wrote /private/tmp/x/verif_17_12.sql done';
    const [m] = findPathMatches(text);
    expect(m?.path).toBe('/private/tmp/x/verif_17_12.sql');
    expect(text.slice(m!.start, m!.end)).toBe(m!.path);
  });

  it('finds ~/ paths, quoted paths and paths in parentheses', () => {
    expect(paths('see ~/Documents/a.md')).toEqual(['~/Documents/a.md']);
    expect(paths('"/etc/hosts" and (/usr/bin/env)')).toEqual(['/etc/hosts', '/usr/bin/env']);
  });

  it('drops :line:col suffixes and trailing punctuation', () => {
    expect(paths('/src/a.ts:12:5: error')).toEqual(['/src/a.ts']);
    expect(paths('saved to /tmp/out.txt.')).toEqual(['/tmp/out.txt']);
  });

  it('ignores URLs, words with slashes, and bare slashes', () => {
    expect(paths('https://example.com/a/b')).toEqual([]);
    expect(paths('and/or input/output')).toEqual([]);
    expect(paths('use / or ~/ or //')).toEqual([]);
  });

  it('is bounded on pathological input', () => {
    expect(findPathMatches(' /a'.repeat(10_000)).length).toBeLessThanOrEqual(50);
  });
});
