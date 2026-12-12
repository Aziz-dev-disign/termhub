import type { ChangeEntry } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import {
  buildRows,
  countByFilterKind,
  filterEntries,
  filterKindOf,
  groupEntries,
  keyboardOrder,
  keyString,
  matchesSearch,
  moveSelection,
  rowIndexOf,
  sameKey,
  scrollToRow,
  searchTokens,
  visibleRange,
} from './changes-filter';

let n = 0;
function entry(over: Partial<ChangeEntry> & Pick<ChangeEntry, 'path'>): ChangeEntry {
  return {
    id: `e${n++}`,
    area: 'unstaged',
    kind: 'modified',
    originalPath: null,
    conflict: null,
    lines: null,
    binary: null,
    fingerprint: 'fp',
    ...over,
  };
}

const ENTRIES: ChangeEntry[] = [
  entry({ path: 'src/merge.ts', area: 'conflicted', kind: 'unmerged', conflict: 'both-modified' }),
  entry({ path: 'src/app/main.ts', area: 'staged', kind: 'modified' }),
  entry({ path: 'src/new.ts', area: 'staged', kind: 'renamed', originalPath: 'src/old.ts' }),
  entry({ path: 'lib/copy.ts', area: 'staged', kind: 'copied', originalPath: 'lib/orig.ts' }),
  entry({ path: 'gone.ts', area: 'staged', kind: 'deleted' }),
  entry({ path: 'src/app/main.ts', area: 'unstaged', kind: 'modified' }),
  entry({ path: 'link', area: 'unstaged', kind: 'type-changed' }),
  entry({ path: 'notes/todo.md', area: 'untracked', kind: 'untracked' }),
  entry({ path: 'added.ts', area: 'staged', kind: 'added' }),
];

describe('changes filter', () => {
  it('maps every kind to its chip', () => {
    expect(ENTRIES.map(filterKindOf)).toEqual([
      'conflict',
      'modified',
      'renamed',
      'renamed',
      'deleted',
      'modified',
      'modified',
      'untracked',
      'added',
    ]);
  });

  it('searches by tokens on the path and the original path, case-insensitively', () => {
    expect(searchTokens('  Src   APP ')).toEqual(['src', 'app']);
    expect(searchTokens('   ')).toEqual([]);
    const renamed = ENTRIES[2]!;
    expect(matchesSearch(renamed, ['old'])).toBe(true);
    expect(matchesSearch(renamed, ['src', 'new'])).toBe(true);
    expect(matchesSearch(renamed, ['src', 'nope'])).toBe(false);
    expect(filterEntries(ENTRIES, { query: 'MAIN', kinds: new Set() }).map((e) => e.area)).toEqual(['staged', 'unstaged']);
  });

  it('filters by kind (empty set = all) combined with the search', () => {
    expect(filterEntries(ENTRIES, { query: '', kinds: new Set() })).toHaveLength(ENTRIES.length);
    expect(filterEntries(ENTRIES, { query: '', kinds: new Set(['renamed']) }).map((e) => e.path)).toEqual([
      'src/new.ts',
      'lib/copy.ts',
    ]);
    expect(filterEntries(ENTRIES, { query: 'src', kinds: new Set(['renamed', 'conflict']) }).map((e) => e.path)).toEqual([
      'src/merge.ts',
      'src/new.ts',
    ]);
  });

  it('counts the chips under the current search', () => {
    expect(countByFilterKind(ENTRIES, '')).toEqual({ modified: 3, added: 1, deleted: 1, renamed: 2, untracked: 1, conflict: 1 });
    expect(countByFilterKind(ENTRIES, 'src')).toEqual({ modified: 2, added: 0, deleted: 0, renamed: 1, untracked: 0, conflict: 1 });
  });

  it('groups by area in a fixed order and keeps a file both staged and unstaged in both groups', () => {
    const groups = groupEntries([...ENTRIES].reverse());
    expect(groups.map((g) => [g.area, g.entries.length])).toEqual([
      ['conflicted', 1],
      ['staged', 5],
      ['unstaged', 2],
      ['untracked', 1],
    ]);
    const mains = groups.flatMap((g) => g.entries.filter((e) => e.path === 'src/app/main.ts').map((e) => e.area));
    expect(mains).toEqual(['staged', 'unstaged']);
    expect(groupEntries([])).toEqual([]);
  });

  it('builds rows with collapsible groups and a keyboard order that skips collapsed ones', () => {
    const groups = groupEntries(ENTRIES);
    const rows = buildRows(groups, new Set(['staged']));
    expect(rows.filter((r) => r.type === 'group')).toHaveLength(4);
    const staged = rows.find((r) => r.type === 'group' && r.area === 'staged');
    expect(staged).toEqual({ type: 'group', area: 'staged', count: 5, collapsed: true });
    const order = keyboardOrder(rows);
    expect(order.map((e) => e.area)).toEqual(['conflicted', 'unstaged', 'unstaged', 'untracked']);
    expect(rowIndexOf(rows, { area: 'untracked', path: 'notes/todo.md' })).toBe(rows.length - 1);
    expect(rowIndexOf(rows, { area: 'staged', path: 'gone.ts' })).toBe(-1);
    expect(rowIndexOf(rows, null)).toBe(-1);
  });

  it('moves the selection without wrapping', () => {
    const order = keyboardOrder(buildRows(groupEntries(ENTRIES), new Set()));
    const first = order[0]!;
    const last = order[order.length - 1]!;
    expect(moveSelection(order, null, 1)).toBe(first);
    expect(moveSelection(order, null, -1)).toBe(last);
    expect(moveSelection(order, first, -1)).toBe(first);
    expect(moveSelection(order, first, 1)).toBe(order[1]);
    expect(moveSelection(order, last, 1)).toBe(last);
    expect(moveSelection(order, order[3]!, 'first')).toBe(first);
    expect(moveSelection(order, first, 'last')).toBe(last);
    expect(moveSelection([], first, 1)).toBeNull();
    // Unknown current key (e.g. filtered out): starts from the end of the move.
    expect(moveSelection(order, { area: 'staged', path: 'nope' }, 1)).toBe(first);
  });

  it('compares and stringifies keys', () => {
    expect(sameKey({ area: 'staged', path: 'a' }, { area: 'staged', path: 'a' })).toBe(true);
    expect(sameKey({ area: 'staged', path: 'a' }, { area: 'unstaged', path: 'a' })).toBe(false);
    expect(sameKey(null, null)).toBe(false);
    expect(keyString({ area: 'staged', path: 'a' })).not.toBe(keyString({ area: 'unstaged', path: 'a' }));
  });

  it('computes the rendered window and the scroll needed to show a row', () => {
    expect(visibleRange(0, 24, 0, 500)).toEqual({ start: 0, end: 0 });
    expect(visibleRange(1000, 24, 0, 240, 5)).toEqual({ start: 0, end: 16 });
    expect(visibleRange(1000, 24, 2400, 240, 5)).toEqual({ start: 95, end: 116 });
    expect(visibleRange(10, 24, 2400, 240, 5)).toEqual({ start: 95, end: 95 });
    expect(scrollToRow(0, 24, 100, 240)).toBe(0);
    expect(scrollToRow(20, 24, 0, 240)).toBe(21 * 24 - 240);
    expect(scrollToRow(5, 24, 0, 240)).toBe(0);
  });
});
