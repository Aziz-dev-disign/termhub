import type { ChangeArea, ChangeEntry, ChangeKind } from '@termhub/shared';

/**
 * Pure helpers of the File Changes Explorer list (Agent Intelligence phase 1):
 * entry keys, token search, change-type filters, grouping by area and the
 * keyboard order. No React, no IPC. Relative imports only: unit-tested
 * without the `@renderer` alias.
 */

/** Display order of the groups (same as Main's listing order). */
export const AREA_ORDER: readonly ChangeArea[] = ['conflicted', 'staged', 'unstaged', 'untracked'];

/** Filter chips. Several kinds map to one chip (copied -> renamed, type-changed -> modified). */
export type FilterKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict';
export const FILTER_KINDS: readonly FilterKind[] = ['modified', 'added', 'deleted', 'renamed', 'untracked', 'conflict'];

const KIND_TO_FILTER: Record<ChangeKind, FilterKind> = {
  modified: 'modified',
  'type-changed': 'modified',
  added: 'added',
  deleted: 'deleted',
  renamed: 'renamed',
  copied: 'renamed',
  untracked: 'untracked',
  unmerged: 'conflict',
};

export function filterKindOf(entry: Pick<ChangeEntry, 'kind' | 'area'>): FilterKind {
  return entry.area === 'conflicted' ? 'conflict' : KIND_TO_FILTER[entry.kind];
}

/**
 * Identity of an entry across scans: its area and path. Entry ids (`e<n>`)
 * are only valid inside one scan; a file both staged and unstaged has two
 * keys (one per area).
 */
export interface EntryKey {
  area: ChangeArea;
  path: string;
}

export function entryKeyOf(entry: Pick<ChangeEntry, 'area' | 'path'>): EntryKey {
  return { area: entry.area, path: entry.path };
}

export function sameKey(a: EntryKey | null, b: EntryKey | null): boolean {
  return a !== null && b !== null && a.area === b.area && a.path === b.path;
}

/** Stable string form (React keys, DOM ids). NUL cannot occur in a Git path. */
export function keyString(key: EntryKey): string {
  return `${key.area}\u0000${key.path}`;
}

export function findEntry(entries: readonly ChangeEntry[], key: EntryKey | null): ChangeEntry | null {
  if (!key) return null;
  return entries.find((e) => e.area === key.area && e.path === key.path) ?? null;
}

/** Lower-cased, whitespace-separated search tokens. */
export function searchTokens(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/** Every token must appear in the path or the original path (rename / copy source). */
export function matchesSearch(entry: Pick<ChangeEntry, 'path' | 'originalPath'>, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = `${entry.path}\n${entry.originalPath ?? ''}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export interface ChangesFilter {
  query: string;
  /** Empty: every kind. */
  kinds: ReadonlySet<FilterKind>;
}

export function filterEntries(entries: readonly ChangeEntry[], filter: ChangesFilter): ChangeEntry[] {
  const tokens = searchTokens(filter.query);
  return entries.filter(
    (entry) => matchesSearch(entry, tokens) && (filter.kinds.size === 0 || filter.kinds.has(filterKindOf(entry))),
  );
}

/** Chip counts: entries of each kind matching the search (ignoring the kind filter itself). */
export function countByFilterKind(entries: readonly ChangeEntry[], query: string): Record<FilterKind, number> {
  const tokens = searchTokens(query);
  const counts: Record<FilterKind, number> = { modified: 0, added: 0, deleted: 0, renamed: 0, untracked: 0, conflict: 0 };
  for (const entry of entries) if (matchesSearch(entry, tokens)) counts[filterKindOf(entry)] += 1;
  return counts;
}

export interface ChangeGroup {
  area: ChangeArea;
  entries: ChangeEntry[];
}

/** Non-empty groups in AREA_ORDER; entries keep the listing order (by path). */
export function groupEntries(entries: readonly ChangeEntry[]): ChangeGroup[] {
  const byArea = new Map<ChangeArea, ChangeEntry[]>();
  for (const entry of entries) {
    const list = byArea.get(entry.area);
    if (list) list.push(entry);
    else byArea.set(entry.area, [entry]);
  }
  return AREA_ORDER.flatMap((area) => {
    const list = byArea.get(area);
    return list ? [{ area, entries: list }] : [];
  });
}

/** Rows of the windowed list: a header per group, then its entries unless collapsed. */
export type ChangeRow =
  | { type: 'group'; area: ChangeArea; count: number; collapsed: boolean }
  | { type: 'entry'; entry: ChangeEntry };

export function buildRows(groups: readonly ChangeGroup[], collapsed: ReadonlySet<ChangeArea>): ChangeRow[] {
  const rows: ChangeRow[] = [];
  for (const group of groups) {
    const isCollapsed = collapsed.has(group.area);
    rows.push({ type: 'group', area: group.area, count: group.entries.length, collapsed: isCollapsed });
    if (!isCollapsed) for (const entry of group.entries) rows.push({ type: 'entry', entry });
  }
  return rows;
}

/** Entries reachable with the keyboard, in display order (collapsed groups skipped). */
export function keyboardOrder(rows: readonly ChangeRow[]): ChangeEntry[] {
  return rows.flatMap((row) => (row.type === 'entry' ? [row.entry] : []));
}

export type SelectionMove = 1 | -1 | 'first' | 'last';

/**
 * The entry selected after a keyboard move. Without a current selection (or
 * when it is not in `order`), down/first selects the first entry and
 * up/last the last one. Moves stop at the ends (no wrap).
 */
export function moveSelection(order: readonly ChangeEntry[], current: EntryKey | null, move: SelectionMove): ChangeEntry | null {
  if (order.length === 0) return null;
  if (move === 'first') return order[0] ?? null;
  if (move === 'last') return order[order.length - 1] ?? null;
  const index = current ? order.findIndex((e) => e.area === current.area && e.path === current.path) : -1;
  if (index < 0) return (move === 1 ? order[0] : order[order.length - 1]) ?? null;
  const next = Math.min(order.length - 1, Math.max(0, index + move));
  return order[next] ?? null;
}

/** Index of the row showing `key`, or -1. */
export function rowIndexOf(rows: readonly ChangeRow[], key: EntryKey | null): number {
  if (!key) return -1;
  return rows.findIndex((row) => row.type === 'entry' && row.entry.area === key.area && row.entry.path === key.path);
}

/**
 * Window of a fixed-row-height list: the first and last (exclusive) rows to
 * render for a scroll position, with `overscan` extra rows on each side.
 */
export function visibleRange(
  rowCount: number,
  rowHeight: number,
  scrollTop: number,
  viewportHeight: number,
  overscan = 8,
): { start: number; end: number } {
  if (rowCount === 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const count = Math.ceil(Math.max(0, viewportHeight) / rowHeight) + 1;
  const start = Math.max(0, first - overscan);
  const end = Math.min(rowCount, first + count + overscan);
  return { start, end: Math.max(start, end) };
}

/** scrollTop that brings row `index` fully into view (unchanged if it already is). */
export function scrollToRow(index: number, rowHeight: number, scrollTop: number, viewportHeight: number): number {
  const top = index * rowHeight;
  const bottom = top + rowHeight;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight) return Math.max(0, bottom - viewportHeight);
  return scrollTop;
}
