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

// ---------------------------------------------------------------------------
// Phase 5: scopes, caps, hidden count
// ---------------------------------------------------------------------------

import { PALETTE_KIND_CAPS, PALETTE_KIND_ORDER as CONTRACT_ORDER, PALETTE_TOTAL_LIMIT } from './palette-contract';
import { PALETTE_KIND_ORDER, searchPalette } from './palette-search';

const cmd = (id: string, name: string, commandKind: string, aliases: string[] = [], fields: string[] = []): PaletteEntry => ({
  kind: 'agent-command',
  id,
  name,
  aliases,
  commandKind,
  fields,
});
const skill = (id: string, name: string, aliases: string[] = []): PaletteEntry => ({ kind: 'skill', id, name, aliases, fields: [] });
const section = (id: string, name: string): PaletteEntry => ({ kind: 'settings-section', id, name, fields: [] });

describe('palette-search: contract migration', () => {
  it('PALETTE_KIND_ORDER is the contract one', () => {
    expect(PALETTE_KIND_ORDER).toBe(CONTRACT_ORDER);
  });
});

describe('searchPalette', () => {
  it('empty query: existing kinds only, in kind order, no hidden', () => {
    const entries = [cmd('c1', '/compact', 'slash-command'), skill('s1', 'deploy'), section('general', 'General'), session('1', 'api')];
    const { results, hiddenCount } = searchPalette(entries, '   ');
    expect(results.map((r) => r.kind)).toEqual(['session']);
    expect(hiddenCount).toBe(0);
  });

  it('strips the leading slash / dashes on the entry side, copies nothing itself', () => {
    const entries = [cmd('c1', '/compact', 'slash-command'), cmd('o1', '--add-dir', 'cli-option')];
    expect(searchPalette(entries, 'compact').results.map((r) => r.id)).toEqual(['c1']);
    expect(searchPalette(entries, 'add-dir').results.map((r) => r.id)).toEqual(['o1']);
    expect(searchPalette(entries, '/compact').results.map((r) => r.id)).toEqual(['c1']);
    expect(searchPalette(entries, '--add-dir').results.map((r) => r.id)).toEqual(['o1']);
    expect(searchPalette(entries, '-add-dir').results.map((r) => r.id)).toEqual(['o1']);
  });

  it('matches aliases', () => {
    const entries = [cmd('c1', '/clear', 'slash-command', ['/reset', '/new'])];
    expect(searchPalette(entries, 'reset').results).toHaveLength(1);
    expect(searchPalette(entries, '/new').results).toHaveLength(1);
    expect(scoreEntry(entries[0]!, ['reset'])).toBe(100);
  });

  it('scope in-session: slash commands, skills, workflows and local skills only', () => {
    const entries = [
      cmd('a', 'review-x', 'slash-command'),
      cmd('b', 'review-skill', 'skill'),
      cmd('c', 'review-wf', 'workflow'),
      cmd('d', 'review-opt', 'cli-option'),
      cmd('e', 'review-cli', 'cli-command'),
      skill('s', 'review'),
      section('general', 'review'),
      session('1', 'review'),
    ];
    expect(searchPalette(entries, '/review').results.map((r) => r.id).sort()).toEqual(['a', 'b', 'c', 's']);
  });

  it('scope options: cli-option agent commands only', () => {
    const entries = [cmd('o1', '--model', 'cli-option'), cmd('c1', '/model', 'slash-command'), skill('s', 'model'), session('1', 'model')];
    expect(searchPalette(entries, '--model').results.map((r) => r.id)).toEqual(['o1']);
    expect(searchPalette(entries, '-m').results.map((r) => r.id)).toEqual(['o1']);
  });

  it('prefix scopes with no text list the whole scope (no caps), then overflow is hidden', () => {
    const entries = Array.from({ length: 60 }, (_, i) => cmd(`o${i}`, `--opt${i}`, 'cli-option'));
    const { results, hiddenCount } = searchPalette(entries, '--');
    expect(results).toHaveLength(PALETTE_TOTAL_LIMIT);
    expect(hiddenCount).toBe(10);
  });

  it('caps apply AFTER ranking (best ones kept) in scope all, with hiddenCount', () => {
    const entries = [
      ...Array.from({ length: 10 }, (_, i) => cmd(`c${i}`, `mcp-thing-${i}`, 'slash-command')),
      cmd('best', 'mcp', 'cli-command', [], []),
    ];
    const { results, hiddenCount } = searchPalette(entries, 'mcp');
    expect(PALETTE_KIND_CAPS['agent-command']).toBe(6);
    const shown = results.filter((r) => r.kind === 'agent-command');
    // The exact match is exempt from the cap and ranks first; 6 others are kept.
    expect(results[0]!.id).toBe('best');
    expect(shown).toHaveLength(7);
    expect(hiddenCount).toBe(4);
  });

  it('exact matches (name or alias) are exempt from the caps', () => {
    const entries = [
      ...Array.from({ length: 8 }, (_, i) => cmd(`n${i}`, `compact-${i}`, 'slash-command')),
      cmd('x1', '/compact', 'slash-command'),
      cmd('x2', 'other', 'slash-command', ['compact']),
    ];
    const { results } = searchPalette(entries, 'compact');
    const ids = results.map((r) => r.id);
    expect(ids).toContain('x1');
    expect(ids).toContain('x2');
    expect(results.filter((r) => r.kind === 'agent-command' && r.id.startsWith('n'))).toHaveLength(6);
  });

  it('sessions, projects and actions are never hidden by agent commands', () => {
    const entries: PaletteEntry[] = [
      ...Array.from({ length: 40 }, (_, i) => cmd(`c${i}`, `api-cmd-${i}`, 'slash-command')),
      session('1', 'api-server'),
      { kind: 'project', id: 'p', name: 'api', fields: [] },
      { kind: 'action', id: 'a', name: 'api action', fields: [] },
    ];
    const kinds = searchPalette(entries, 'api').results.map((r) => r.kind);
    expect(kinds).toContain('session');
    expect(kinds).toContain('project');
    expect(kinds).toContain('action');
  });

  it('no caps with a scope prefix; caps for skills too', () => {
    const skills = Array.from({ length: 9 }, (_, i) => skill(`s${i}`, `deploy-${i}`));
    expect(searchPalette(skills, 'deploy').results).toHaveLength(6);
    expect(searchPalette(skills, 'deploy').hiddenCount).toBe(3);
    expect(searchPalette(skills, '/deploy').results).toHaveLength(9);
    expect(searchPalette(skills, '/deploy').hiddenCount).toBe(0);
  });

  it('new kinds rank after actions at equal score; stable order at equal score', () => {
    const entries = [
      skill('s', 'sync'),
      cmd('c', 'sync', 'slash-command'),
      section('general', 'sync'),
      { kind: 'action', id: 'a', name: 'sync', fields: [] } as PaletteEntry,
      session('1', 'sync'),
    ];
    expect(searchPalette(entries, 'sync').results.map((r) => r.kind)).toEqual(['session', 'action', 'settings-section', 'agent-command', 'skill']);
    const same = [cmd('c2', 'zz', 'slash-command'), cmd('c1', 'zz', 'slash-command')];
    expect(searchPalette(same, 'zz').results.map((r) => r.id)).toEqual(['c2', 'c1']);
  });

  it('settings sections are searchable in scope all only', () => {
    const entries = [section('terminal', 'Terminal')];
    expect(searchPalette(entries, 'term').results).toHaveLength(1);
    expect(searchPalette(entries, '/term').results).toHaveLength(0);
  });

  it('hiddenCount counts cap and overflow hidden entries', () => {
    const entries = [
      ...Array.from({ length: 49 }, (_, i) => session(`${i}`, `same ${i}`)),
      ...Array.from({ length: 4 }, (_, i) => session(`x${i}`, `same x${i}`)),
    ];
    const { results, hiddenCount } = searchPalette(entries, 'same');
    expect(results).toHaveLength(50);
    expect(hiddenCount).toBe(3);
  });

  it('~2000 synthetic entries: fast and deterministic', () => {
    const entries: PaletteEntry[] = [];
    for (let i = 0; i < 2000; i += 1) {
      entries.push(i % 3 === 0 ? skill(`s${i}`, `skill-${i}`) : cmd(`c${i}`, `/cmd-${i}`, i % 2 ? 'slash-command' : 'cli-option', [`alias-${i}`], [`summary ${i} about things`]));
    }
    const started = performance.now();
    const first = searchPalette(entries, 'cmd 1');
    const second = searchPalette(entries, 'cmd 1');
    const elapsed = (performance.now() - started) / 2;
    expect(elapsed).toBeLessThan(100);
    expect(second.results.map((r) => r.id)).toEqual(first.results.map((r) => r.id));
    expect(second.hiddenCount).toBe(first.hiddenCount);
  });
});
