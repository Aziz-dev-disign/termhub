import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { ChangeArea, ChangeEntry } from '@termhub/shared';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import {
  FILTER_KINDS,
  buildRows,
  countByFilterKind,
  entryKeyOf,
  filterEntries,
  groupEntries,
  keyboardOrder,
  keyString,
  moveSelection,
  rowIndexOf,
  sameKey,
  scrollToRow,
  visibleRange,
  type ChangeRow,
  type EntryKey,
  type SelectionMove,
} from '@renderer/lib/changes-filter';
import { cn } from '@renderer/lib/utils';
import { useChangesStore } from '@renderer/stores/changes-store';
import { useMessages } from '@renderer/stores/language-store';

import { LineCounts, StatusLetter } from './changes-ui';

/** Fixed row height of the windowed list (px). */
const ROW_HEIGHT = 26;

interface ChangesListProps {
  entries: readonly ChangeEntry[];
  selected: EntryKey | null;
  onSelect: (key: EntryKey) => void;
  /** Enter: move the focus to the diff. */
  onOpenDiff: () => void;
  listRef: RefObject<HTMLDivElement | null>;
  /** The data is not current (failed refresh): dimmed. */
  notCurrent: boolean;
}

/** Search + kind filters + the grouped, windowed file list (listbox). */
export function ChangesList({ entries, selected, onSelect, onOpenDiff, listRef, notCurrent }: ChangesListProps) {
  const m = useMessages().changes;
  const query = useChangesStore((s) => s.query);
  const kinds = useChangesStore((s) => s.kinds);
  const collapsed = useChangesStore((s) => s.collapsed);
  const setQuery = useChangesStore((s) => s.setQuery);
  const toggleKind = useChangesStore((s) => s.toggleKind);
  const clearFilters = useChangesStore((s) => s.clearFilters);
  const toggleCollapsed = useChangesStore((s) => s.toggleCollapsed);
  const focusRequest = useChangesStore((s) => s.searchFocusRequest);
  const searchRef = useRef<HTMLInputElement>(null);

  // ⌘F / Find menu while this view is shown.
  useEffect(() => {
    if (focusRequest === 0) return;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [focusRequest]);

  const kindSet = useMemo(() => new Set(kinds), [kinds]);
  const collapsedSet = useMemo(() => new Set(collapsed), [collapsed]);
  const counts = useMemo(() => countByFilterKind(entries, query), [entries, query]);
  const visible = useMemo(() => filterEntries(entries, { query, kinds: kindSet }), [entries, query, kindSet]);
  const rows = useMemo(() => buildRows(groupEntries(visible), collapsedSet), [visible, collapsedSet]);
  const order = useMemo(() => keyboardOrder(rows), [rows]);
  const filtering = query.trim().length > 0 || kinds.length > 0;

  const move = (how: SelectionMove): void => {
    const next = moveSelection(order, selected, how);
    if (next) onSelect(entryKeyOf(next));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border-subtle px-2.5 py-2">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-subtle-foreground" />
          <input
            ref={searchRef}
            data-testid="changes-search"
            type="search"
            aria-label={m.search.label}
            placeholder={m.search.placeholder}
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                if (query) setQuery('');
                else listRef.current?.focus();
              } else if (event.key === 'ArrowDown' || event.key === 'Enter') {
                event.preventDefault();
                listRef.current?.focus();
                if (!order.some((e) => sameKey(entryKeyOf(e), selected))) move('first');
              }
            }}
            className="app-no-drag h-7 w-full min-w-0 rounded-md border border-input bg-background pr-7 pl-7 text-sm text-foreground outline-none select-text placeholder:text-subtle-foreground focus-visible:border-primary/70 focus-visible:ring-2 focus-visible:ring-ring/25 [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <IconButton
              size="sm"
              label={m.search.clear}
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              className="absolute top-1/2 right-1 -translate-y-1/2"
            >
              <X />
            </IconButton>
          ) : null}
        </div>
        <div role="group" aria-label={m.filterBar.label} className="flex flex-wrap items-center gap-1">
          {FILTER_KINDS.map((kind) => {
            const active = kindSet.has(kind);
            return (
              <button
                key={kind}
                type="button"
                data-testid={`changes-filter-${kind}`}
                data-count={counts[kind]}
                aria-pressed={active}
                disabled={counts[kind] === 0 && !active}
                onClick={() => toggleKind(kind)}
                className={cn(
                  'app-no-drag flex h-5 items-center gap-1 rounded-sm border px-1.5 text-2xs font-medium outline-none transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40',
                  active
                    ? 'border-primary/50 bg-primary/15 text-foreground'
                    : 'border-border text-muted-foreground hover:bg-surface-3 hover:text-foreground',
                )}
              >
                {m.filters[kind]}
                <span className="font-mono tabular-nums text-subtle-foreground">{counts[kind]}</span>
              </button>
            );
          })}
          {filtering ? (
            <button
              type="button"
              data-testid="changes-filter-clear"
              onClick={clearFilters}
              className="app-no-drag ml-auto rounded-sm px-1 text-2xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {m.filterBar.clear}
            </button>
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        <p data-testid="changes-no-match" className="px-3 py-4 text-sm text-subtle-foreground">
          {m.list.noMatch}
        </p>
      ) : (
        <WindowedList
          rows={rows}
          selected={selected}
          listRef={listRef}
          notCurrent={notCurrent}
          onSelect={onSelect}
          onToggleGroup={toggleCollapsed}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
            const keyMoves: Record<string, SelectionMove> = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' };
            const letterMoves: Record<string, SelectionMove> = { j: 1, k: -1 };
            const how = keyMoves[event.key] ?? (event.altKey ? undefined : letterMoves[event.key]);
            if (how !== undefined) {
              event.preventDefault();
              move(how);
            } else if (event.key === 'Enter' && selected) {
              event.preventDefault();
              onOpenDiff();
            }
          }}
        />
      )}
      <p className="shrink-0 border-t border-border-subtle px-3 py-1 text-2xs text-subtle-foreground">{m.list.keyboardHint}</p>
    </div>
  );
}

interface WindowedListProps {
  rows: readonly ChangeRow[];
  selected: EntryKey | null;
  listRef: RefObject<HTMLDivElement | null>;
  notCurrent: boolean;
  onSelect: (key: EntryKey) => void;
  onToggleGroup: (area: ChangeArea) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * In-house windowing: fixed-height rows, only the visible slice (plus an
 * overscan) is in the DOM, so a 5000-entry listing stays responsive.
 */
function WindowedList({ rows, selected, listRef, notCurrent, onSelect, onToggleGroup, onKeyDown }: WindowedListProps) {
  const m = useMessages().changes;
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);

  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node) return undefined;
    setHeight(node.clientHeight);
    const observer = new ResizeObserver(() => setHeight(node.clientHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [listRef]);

  const selectedIndex = rowIndexOf(rows, selected);
  const selectedId = selected ? keyString(selected) : null;

  // Keep the selection in view (keyboard moves, prev / next buttons).
  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node || selectedIndex < 0) return;
    const next = scrollToRow(selectedIndex, ROW_HEIGHT, node.scrollTop, node.clientHeight);
    if (next !== node.scrollTop) node.scrollTop = next;
    // Only when the selection itself changes, not on every refresh.
  }, [selectedId]);

  const { start, end } = visibleRange(rows.length, ROW_HEIGHT, scrollTop, height);
  const activeId = selectedIndex >= start && selectedIndex < end ? `changes-row-${selectedIndex}` : undefined;

  return (
    <div
      ref={listRef}
      role="listbox"
      tabIndex={0}
      aria-label={m.list.label}
      aria-activedescendant={activeId}
      data-testid="changes-list"
      data-not-current={notCurrent ? 'true' : 'false'}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onKeyDown={onKeyDown}
      className={cn(
        'relative min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40',
        notCurrent && 'opacity-60',
      )}
    >
      <div style={{ height: rows.length * ROW_HEIGHT }} className="relative">
        {rows.slice(start, end).map((row, offset) => {
          const index = start + offset;
          const style = { top: index * ROW_HEIGHT, height: ROW_HEIGHT };
          if (row.type === 'group') {
            const label = m.areas[row.area];
            return (
              <div
                key={`group:${row.area}`}
                role="presentation"
                data-testid={`changes-group-${row.area}`}
                data-count={row.count}
                data-collapsed={row.collapsed ? 'true' : 'false'}
                style={style}
                className="absolute inset-x-0 flex items-center bg-background px-1.5"
              >
                <button
                  type="button"
                  tabIndex={-1}
                  aria-expanded={!row.collapsed}
                  aria-label={row.collapsed ? m.list.expand(label) : m.list.collapse(label)}
                  title={m.areaTitles[row.area]}
                  onClick={() => onToggleGroup(row.area)}
                  className={cn(
                    'app-no-drag flex h-5 min-w-0 flex-1 items-center gap-1 rounded-sm px-1 text-left text-2xs font-semibold tracking-wide text-muted-foreground uppercase outline-none hover:text-foreground',
                    row.area === 'conflicted' && 'text-destructive hover:text-destructive',
                  )}
                >
                  {row.collapsed ? <ChevronRight aria-hidden className="size-3" /> : <ChevronDown aria-hidden className="size-3" />}
                  <span className="truncate">{label}</span>
                  <span className="font-mono font-normal text-subtle-foreground tabular-nums">{row.count}</span>
                </button>
              </div>
            );
          }
          return (
            <EntryRow
              key={`entry:${keyString(entryKeyOf(row.entry))}`}
              id={`changes-row-${index}`}
              entry={row.entry}
              selected={index === selectedIndex}
              style={style}
              onSelect={() => {
                onSelect(entryKeyOf(row.entry));
                listRef.current?.focus();
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? { dir: '', name: path } : { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

interface EntryRowProps {
  id: string;
  entry: ChangeEntry;
  selected: boolean;
  style: { top: number; height: number };
  onSelect: () => void;
}

function EntryRow({ id, entry, selected, style, onSelect }: EntryRowProps) {
  const m = useMessages().changes;
  const { dir, name } = splitPath(entry.path);
  const title = entry.originalPath ? `${entry.path} ← ${entry.originalPath}` : entry.path;
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      data-testid="changes-entry"
      data-area={entry.area}
      data-kind={entry.kind}
      data-path={entry.path}
      data-original-path={entry.originalPath ?? undefined}
      data-selected={selected ? 'true' : 'false'}
      title={title}
      style={style}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={cn(
        'absolute inset-x-0 flex cursor-default items-center gap-2 pr-2.5 pl-5 text-xs',
        selected ? 'bg-primary/14 text-foreground' : 'text-foreground/85 hover:bg-surface-2',
      )}
    >
      {selected ? <span aria-hidden className="absolute top-1 bottom-1 left-0 w-0.5 rounded-full bg-primary" /> : null}
      <StatusLetter entry={entry} />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 font-mono">
        <span className="shrink-0 truncate text-foreground">{name}</span>
        <span className="min-w-0 truncate text-2xs text-subtle-foreground" dir="rtl">
          {/* rtl keeps the END of a long directory visible; the ltr isolate keeps the path order. */}
          {dir ? <bdi dir="ltr">{dir}</bdi> : null}
        </span>
        {entry.originalPath ? (
          <span className="min-w-0 shrink truncate text-2xs text-subtle-foreground">← {entry.originalPath}</span>
        ) : null}
      </span>
      {entry.conflict ? (
        <span className="shrink-0 text-2xs text-destructive">{m.conflicts[entry.conflict]}</span>
      ) : entry.binary ? (
        <span className="shrink-0 text-2xs text-subtle-foreground">{m.list.binary}</span>
      ) : entry.lines ? (
        <span title={m.list.lines(entry.lines.added, entry.lines.deleted)}>
          <LineCounts lines={entry.lines} />
        </span>
      ) : null}
    </div>
  );
}
