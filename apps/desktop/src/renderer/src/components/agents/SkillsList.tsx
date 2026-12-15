import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { RemovedSkill, SkillEntry } from '@termhub/shared';
import { SKILL_AGENTS, SKILL_SCOPES } from '@termhub/shared/skills';
import { Search, X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { scrollToRow, visibleRange, type SelectionMove } from '@renderer/lib/changes-filter';
import { formatDateTime } from '@renderer/lib/i18n/format';
import {
  CHANGE_FILTERS,
  STATE_CLASSES,
  buildSkillRows,
  countSkills,
  filterRemoved,
  filterSkills,
  isDuplicate,
  isFiltering,
  moveSkillSelection,
  skillKeyOf,
  skillKeyboardOrder,
  stateClassOf,
  type SkillKey,
  type SkillRow,
  type SkillsFilter,
} from '@renderer/lib/skills-filter';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useSkillsStore } from '@renderer/stores/skills-store';

import { SkillBadges } from './skills-ui';

/** Fixed row height of the windowed list (px). */
const ROW_HEIGHT = 28;

type ListRow = SkillRow | { type: 'removed-header'; count: number } | { type: 'removed'; item: RemovedSkill };

/** The filter of the store's chips (one memoized object). */
function useSkillsFilter(): SkillsFilter {
  const query = useSkillsStore((s) => s.query);
  const agents = useSkillsStore((s) => s.agents);
  const scopes = useSkillsStore((s) => s.scopeFilter);
  const states = useSkillsStore((s) => s.states);
  const changes = useSkillsStore((s) => s.changes);
  const duplicates = useSkillsStore((s) => s.duplicates);
  return useMemo(
    () => ({ query, agents: new Set(agents), scopes: new Set(scopes), states: new Set(states), changes: new Set(changes), duplicates }),
    [query, agents, scopes, states, changes, duplicates],
  );
}

interface SkillsListProps {
  entries: readonly SkillEntry[];
  removed: readonly RemovedSkill[];
  /** When the index used for `change` / `removed` was written (null: first scan). */
  indexedBefore: number | null;
  selected: SkillKey | null;
  onSelect: (key: SkillKey) => void;
  /** Enter: move the focus to the detail. */
  onOpenDetail: () => void;
  listRef: RefObject<HTMLDivElement | null>;
  /** The data is not current (failed refresh): dimmed. */
  notCurrent: boolean;
}

/** Search + faceted filters + the grouped, windowed skill list (listbox), then the removed skills. */
export function SkillsList({ entries, removed, indexedBefore, selected, onSelect, onOpenDetail, listRef, notCurrent }: SkillsListProps) {
  const m = useMessages().skills;
  const language = useLanguage();
  // Actions only (stable references): no subscription to the whole store.
  const store = useSkillsStore.getState();
  const filter = useSkillsFilter();
  const focusRequest = useSkillsStore((s) => s.searchFocusRequest);
  const searchRef = useRef<HTMLInputElement>(null);

  // ⌘F / Find menu while this view is shown.
  useEffect(() => {
    if (focusRequest === 0) return;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [focusRequest]);

  const counts = useMemo(() => countSkills(entries, removed, filter), [entries, removed, filter]);
  // Scope chips: the scopes this listing has (stable while other filters change).
  const presentScopes = useMemo(() => new Set(entries.map((e) => e.scope)), [entries]);
  const visible = useMemo(() => filterSkills(entries, filter), [entries, filter]);
  const removedVisible = useMemo(() => filterRemoved(removed, filter), [removed, filter]);
  const skillRows = useMemo(() => buildSkillRows(visible), [visible]);
  const rows = useMemo<ListRow[]>(
    () =>
      removedVisible.length === 0
        ? skillRows
        : [...skillRows, { type: 'removed-header', count: removedVisible.length }, ...removedVisible.map((item) => ({ type: 'removed' as const, item }))],
    [skillRows, removedVisible],
  );
  const order = useMemo(() => skillKeyboardOrder(skillRows), [skillRows]);
  const filtering = isFiltering(filter);

  const move = (how: SelectionMove): void => {
    const next = moveSkillSelection(order, selected, how);
    if (next) onSelect(skillKeyOf(next));
  };

  const removedHint = indexedBefore !== null ? m.list.removedHint(formatDateTime(language, indexedBefore)) : m.list.removedHintFirst;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border-subtle px-2.5 py-2">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-subtle-foreground" />
          <input
            ref={searchRef}
            data-testid="skills-search"
            type="search"
            aria-label={m.search.label}
            placeholder={m.search.placeholder}
            spellCheck={false}
            autoComplete="off"
            value={filter.query}
            onChange={(event) => store.setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                if (filter.query) store.setQuery('');
                else listRef.current?.focus();
              } else if (event.key === 'ArrowDown' || event.key === 'Enter') {
                event.preventDefault();
                listRef.current?.focus();
                if (!order.some((e) => skillKeyOf(e) === selected)) move('first');
              }
            }}
            className="app-no-drag h-7 w-full min-w-0 rounded-md border border-input bg-background pr-7 pl-7 text-sm text-foreground outline-none select-text placeholder:text-subtle-foreground focus-visible:border-primary/70 focus-visible:ring-2 focus-visible:ring-ring/25 [&::-webkit-search-cancel-button]:hidden"
          />
          {filter.query ? (
            <IconButton
              size="sm"
              label={m.search.clear}
              onClick={() => {
                store.setQuery('');
                searchRef.current?.focus();
              }}
              className="absolute top-1/2 right-1 -translate-y-1/2"
            >
              <X />
            </IconButton>
          ) : null}
        </div>
        <div role="group" aria-label={m.filterBar.label} className="flex flex-col gap-1">
          <FilterLine label={m.filterBar.agent}>
            {SKILL_AGENTS.map((agent) => (
              <FilterChip
                key={agent}
                testId={`skills-filter-agent-${agent}`}
                active={filter.agents.has(agent)}
                count={counts.agents[agent]}
                onClick={() => store.toggleAgent(agent)}
              >
                {m.agents[agent]}
              </FilterChip>
            ))}
          </FilterLine>
          <FilterLine label={m.filterBar.scope}>
            {SKILL_SCOPES.filter((scope) => presentScopes.has(scope) || filter.scopes.has(scope)).map((scope) => (
              <FilterChip
                key={scope}
                testId={`skills-filter-scope-${scope}`}
                active={filter.scopes.has(scope)}
                count={counts.scopes[scope]}
                onClick={() => store.toggleScope(scope)}
              >
                {m.scopes[scope]}
              </FilterChip>
            ))}
          </FilterLine>
          <FilterLine label={m.filterBar.state}>
            {STATE_CLASSES.map((state) => (
              <FilterChip
                key={state}
                testId={`skills-filter-state-${state}`}
                active={filter.states.has(state)}
                count={counts.states[state]}
                onClick={() => store.toggleState(state)}
              >
                {m.stateClasses[state]}
              </FilterChip>
            ))}
            <FilterChip testId="skills-filter-duplicates" active={filter.duplicates} count={counts.duplicates} onClick={store.toggleDuplicates}>
              {m.filterBar.duplicates}
            </FilterChip>
          </FilterLine>
          {indexedBefore !== null || removed.length > 0 ? (
          <FilterLine label={m.filterBar.change}>
            {CHANGE_FILTERS.map((change) => (
              <FilterChip
                key={change}
                testId={`skills-filter-change-${change}`}
                active={filter.changes.has(change)}
                count={counts.changes[change]}
                onClick={() => store.toggleChange(change)}
              >
                {m.changes[change]}
              </FilterChip>
            ))}
          </FilterLine>
          ) : null}
          {filtering ? (
            <div className="flex justify-end">
              <button
                type="button"
                data-testid="skills-filter-clear"
                onClick={store.clearFilters}
                className="app-no-drag rounded-sm px-1 text-2xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {m.filterBar.clear}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        <p data-testid="skills-no-match" className="px-3 py-4 text-sm text-subtle-foreground">
          {m.list.noMatch}
        </p>
      ) : (
        <WindowedList
          rows={rows}
          selected={selected}
          listRef={listRef}
          notCurrent={notCurrent}
          removedHint={removedHint}
          firstIndexing={indexedBefore === null}
          onSelect={onSelect}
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
              onOpenDetail();
            }
          }}
        />
      )}
      <p className="shrink-0 border-t border-border-subtle px-3 py-1 text-2xs text-subtle-foreground">{m.list.keyboardHint}</p>
    </div>
  );
}

/** One labelled line of filter chips (also used by Agents › Commands). */
export function FilterLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <span className="w-16 shrink-0 text-2xs text-subtle-foreground">{label}</span>
      {children}
    </div>
  );
}

/** A toggle chip with its faceted count (also used by Agents › Commands). */
export function FilterChip({
  testId,
  active,
  count,
  onClick,
  children,
}: {
  testId: string;
  active: boolean;
  count: number;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      data-count={count}
      aria-pressed={active}
      disabled={count === 0 && !active}
      onClick={onClick}
      className={cn(
        'app-no-drag flex h-5 items-center gap-1 rounded-sm border px-1.5 text-2xs font-medium outline-none transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40',
        active ? 'border-primary/50 bg-primary/15 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-3 hover:text-foreground',
      )}
    >
      {children}
      <span className="font-mono tabular-nums text-subtle-foreground">{count}</span>
    </button>
  );
}

interface WindowedListProps {
  rows: readonly ListRow[];
  selected: SkillKey | null;
  listRef: RefObject<HTMLDivElement | null>;
  notCurrent: boolean;
  removedHint: string;
  /** No previous index: no "new" badge. */
  firstIndexing: boolean;
  onSelect: (key: SkillKey) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/** In-house windowing (same approach as the Changes list): fixed-height rows, only the visible slice is in the DOM. */
function WindowedList({ rows, selected, listRef, notCurrent, removedHint, firstIndexing, onSelect, onKeyDown }: WindowedListProps) {
  const m = useMessages().skills;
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

  const selectedIndex = selected === null ? -1 : rows.findIndex((row) => row.type === 'entry' && skillKeyOf(row.entry) === selected);

  // Keep the selection in view (keyboard moves, related links).
  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node || selectedIndex < 0) return;
    const next = scrollToRow(selectedIndex, ROW_HEIGHT, node.scrollTop, node.clientHeight);
    if (next !== node.scrollTop) node.scrollTop = next;
    // Only when the selection itself changes, not on every refresh.
  }, [selected]);

  const { start, end } = visibleRange(rows.length, ROW_HEIGHT, scrollTop, height);
  const activeId = selectedIndex >= start && selectedIndex < end ? `skills-row-${selectedIndex}` : undefined;

  return (
    <div
      ref={listRef}
      role="listbox"
      tabIndex={0}
      aria-label={m.list.label}
      aria-activedescendant={activeId}
      data-testid="skills-list"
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
          switch (row.type) {
            case 'agent':
              return (
                <div
                  key={`agent:${row.agent}`}
                  role="presentation"
                  data-testid={`skills-group-${row.agent}`}
                  data-count={row.count}
                  style={style}
                  className="absolute inset-x-0 flex items-center gap-1.5 bg-background px-2.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase"
                >
                  <span className="truncate">{m.agents[row.agent]}</span>
                  <span className="font-mono font-normal text-subtle-foreground tabular-nums">{row.count}</span>
                </div>
              );
            case 'scope':
              return (
                <div
                  key={`scope:${row.agent}:${row.scope}`}
                  role="presentation"
                  data-testid={`skills-group-${row.agent}-${row.scope}`}
                  data-count={row.count}
                  style={style}
                  className="absolute inset-x-0 flex items-center gap-1.5 pl-4 text-2xs text-subtle-foreground"
                >
                  <span className="truncate">{m.scopes[row.scope]}</span>
                  <span className="font-mono tabular-nums">{row.count}</span>
                </div>
              );
            case 'removed-header':
              return (
                <div
                  key="removed-header"
                  role="presentation"
                  data-testid="skills-removed"
                  data-count={row.count}
                  title={removedHint}
                  style={style}
                  className="absolute inset-x-0 flex items-center gap-1.5 border-t border-border-subtle bg-background px-2.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase"
                >
                  <span className="truncate">{m.list.removedTitle}</span>
                  <span className="font-mono font-normal text-subtle-foreground tabular-nums">{row.count}</span>
                </div>
              );
            case 'removed':
              return (
                <div
                  key={`removed:${skillKeyOf(row.item)}`}
                  role="presentation"
                  data-testid="skills-removed-entry"
                  data-name={row.item.name}
                  data-agent={row.item.agent}
                  data-scope={row.item.scope}
                  title={`${row.item.path}\n${removedHint}`}
                  style={style}
                  className="absolute inset-x-0 flex items-center gap-2 pr-2.5 pl-5 text-xs text-subtle-foreground"
                >
                  <span className="shrink-0 truncate line-through">{row.item.name}</span>
                  <span className="min-w-0 truncate text-2xs">
                    {m.agents[row.item.agent]} · {m.scopes[row.item.scope]}
                  </span>
                </div>
              );
            case 'entry':
              return (
                <EntryRow
                  key={`entry:${skillKeyOf(row.entry)}`}
                  id={`skills-row-${index}`}
                  entry={row.entry}
                  selected={index === selectedIndex}
                  firstIndexing={firstIndexing}
                  style={style}
                  onSelect={() => {
                    onSelect(skillKeyOf(row.entry));
                    listRef.current?.focus();
                  }}
                />
              );
          }
        })}
      </div>
    </div>
  );
}

const STATE_DOT: Record<'ok' | 'warning' | 'error', string> = {
  ok: 'bg-success/70',
  warning: 'bg-warning',
  error: 'bg-destructive',
};

interface EntryRowProps {
  id: string;
  entry: SkillEntry;
  selected: boolean;
  /** No previous index: no "new" badge (see skillBadges). */
  firstIndexing: boolean;
  style: { top: number; height: number };
  onSelect: () => void;
}

function EntryRow({ id, entry, selected, firstIndexing, style, onSelect }: EntryRowProps) {
  const m = useMessages().skills;
  const state = stateClassOf(entry);
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      data-testid="skills-entry"
      data-key={skillKeyOf(entry)}
      data-name={entry.name}
      data-agent={entry.agent}
      data-format={entry.format}
      data-scope={entry.scope}
      data-source={entry.source}
      data-change={entry.change}
      data-state={entry.state}
      data-state-class={state}
      data-selected={selected ? 'true' : 'false'}
      data-shadowed={entry.shadowedBy !== null ? 'true' : 'false'}
      data-duplicate={isDuplicate(entry) ? 'true' : 'false'}
      data-warnings={entry.warnings.length}
      title={entry.description ? `${entry.name} — ${entry.description}\n${entry.path}` : entry.path}
      style={style}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={cn(
        'absolute inset-x-0 flex cursor-default items-center gap-2 pr-2.5 pl-6 text-xs',
        selected ? 'bg-primary/14 text-foreground' : 'text-foreground/85 hover:bg-surface-2',
        entry.shadowedBy !== null && !selected && 'text-foreground/60',
      )}
    >
      {selected ? <span aria-hidden className="absolute top-1 bottom-1 left-0 w-0.5 rounded-full bg-primary" /> : null}
      <span aria-label={m.stateClasses[state]} title={m.stateClasses[state]} className={cn('size-1.5 shrink-0 rounded-full', STATE_DOT[state])} />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className={cn('shrink-0 truncate font-medium', entry.shadowedBy !== null && 'line-through decoration-foreground/40')}>{entry.name}</span>
        {entry.invocation && entry.invocation !== entry.name ? (
          <span className="min-w-0 truncate font-mono text-2xs text-subtle-foreground">{entry.invocation}</span>
        ) : null}
      </span>
      <SkillBadges entry={entry} firstIndexing={firstIndexing} max={2} className="justify-end" />
    </div>
  );
}
