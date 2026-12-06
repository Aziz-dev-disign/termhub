import { describe, expect, it } from 'vitest';

import {
  isSubsequence,
  moveSelection,
  rankEntries,
  scoreEntry,
  tokenize,
  type PaletteEntry,
} from './palette-search';

const session = (id: string, name: string, fields: string[] = [], live = true): PaletteEntry => ({
  kind: 'session',
  id,
  name,
  fields,
  live,
});

describe('tokenize', () => {
  it('lower-cases and splits on whitespace', () => {
    expect(tokenize('  Api  SERVER ')).toEqual(['api', 'server']);
    expect(tokenize('   ')).toEqual([]);
  });
});

describe('isSubsequence', () => {
  it('matches characters in order', () => {
    expect(isSubsequence('asv', 'api server')).toBe(true);
    expect(isSubsequence('sva', 'api server')).toBe(false);
    expect(isSubsequence('', 'x')).toBe(true);
  });
});

describe('scoreEntry', () => {
  it('is case-insensitive on name and fields', () => {
    expect(scoreEntry(session('1', 'Backend'), ['back'])).not.toBeNull();
    expect(scoreEntry(session('1', 'x', ['/Users/me/Projects/API']), ['api'])).not.toBeNull();
  });

  it('requires every token to match some field', () => {
    const entry = session('1', 'Claude 1', ['/work/api', 'Claude Code']);
    expect(scoreEntry(entry, ['claude', 'api'])).not.toBeNull();
    expect(scoreEntry(entry, ['claude', 'zzz'])).toBeNull();
  });

  it('ranks exact > prefix > word boundary > substring > subsequence on the name', () => {
    const score = (name: string): number => scoreEntry(session('1', name), ['api']) ?? -1;
    const exact = score('api');
    const prefix = score('api server');
    const boundary = score('my-api');
    const substring = score('rapid');
    const fuzzy = score('a pretty idea');
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(boundary);
    expect(boundary).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(fuzzy);
    expect(fuzzy).toBeGreaterThan(0);
  });

  it('does not fuzzy-match single characters or secondary fields', () => {
    expect(scoreEntry(session('1', 'abc'), ['z'])).toBeNull();
    expect(scoreEntry(session('1', 'zzz', ['a/p/i']), ['api'])).toBeNull();
  });

  it('an empty token list matches with score 0', () => {
    expect(scoreEntry(session('1', 'x'), [])).toBe(0);
  });
});

describe('rankEntries', () => {
  const entries: PaletteEntry[] = [
    { kind: 'action', id: 'new-session', name: 'New session', fields: ['create'] },
    { kind: 'project', id: 'p1', name: 'Termhub', fields: ['/Users/me/termhub'] },
    session('s1', 'Shell 1', ['/Users/me/termhub', 'Termhub', 'Shell'], false),
    session('s2', 'Shell 2', ['/Users/me/termhub', 'Termhub', 'Shell'], true),
    { kind: 'unlinked', id: 'termhub_abc', name: 'termhub_abc', fields: [] },
  ];

  it('keeps every entry for an empty query, sessions first, live before ended', () => {
    const ids = rankEntries(entries, '').map((r) => r.entry.id);
    expect(ids).toEqual(['s2', 's1', 'termhub_abc', 'p1', 'new-session']);
  });

  it('ranks the best name match first', () => {
    const ranked = rankEntries(entries, 'termhub');
    expect(ranked[0]?.entry.id).toBe('p1');
    expect(ranked.map((r) => r.entry.id)).toContain('s1');
  });

  it('matches a session by its project path', () => {
    const ids = rankEntries(entries, 'users/me').map((r) => r.entry.id);
    expect(ids).toEqual(['s2', 's1', 'p1']);
  });

  it('matches by agent label', () => {
    const ids = rankEntries(entries, 'shell 2').map((r) => r.entry.id);
    expect(ids[0]).toBe('s2');
  });

  it('returns nothing when no entry matches, and honors the limit', () => {
    expect(rankEntries(entries, 'nothing-here')).toEqual([]);
    expect(rankEntries(entries, '', 2)).toHaveLength(2);
  });
});

describe('moveSelection', () => {
  it('wraps around and handles empty lists', () => {
    expect(moveSelection(0, 1, 3)).toBe(1);
    expect(moveSelection(2, 1, 3)).toBe(0);
    expect(moveSelection(0, -1, 3)).toBe(2);
    expect(moveSelection(-1, 1, 3)).toBe(0);
    expect(moveSelection(-1, -1, 3)).toBe(2);
    expect(moveSelection(0, 1, 0)).toBe(-1);
  });
});
