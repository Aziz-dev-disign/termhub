import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { CatalogAgent } from '@termhub/shared';
import { COMMAND_CATEGORIES, COMMAND_KINDS } from '@termhub/shared/commands';
import { AlertTriangle, Search, ShieldAlert, Trash2, UserRound, X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { scrollToRow, visibleRange, type SelectionMove } from '@renderer/lib/changes-filter';
import { availabilityTone, warningEffects, type WarningEffect } from '@renderer/lib/commands-display';
import {
  AVAILABILITY_VALUES,
  EFFECT_VALUES,
  buildCommandRows,
  commandKeyboardOrder,
  countCommands,
  effectValuesOf,
  filterCommands,
  isFilteringCommands,
  moveCommandSelection,
  presentValues,
  type CommandRow,
  type CommandView,
  type CommandsFilter,
} from '@renderer/lib/commands-filter';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';
import { EMPTY_COMMANDS_FILTER, useCommandsStore } from '@renderer/stores/commands-store';

import { FilterChip, FilterLine } from './SkillsList';
import { Chip } from './skills-ui';

/** Fixed row height of the windowed list (px). */
const ROW_HEIGHT = 28;

/** The filter of the store (search + this agent's chips), as one memoized object. */
export function useCommandsFilter(agent: CatalogAgent): CommandsFilter {
  const query = useCommandsStore((s) => s.query);
  const chips = useCommandsStore((s) => s.filters[agent]) ?? EMPTY_COMMANDS_FILTER;
  return useMemo(
    () => ({
      query,
      kinds: new Set(chips.kinds),
      categories: new Set(chips.categories),
      availabilities: new Set(chips.availabilities),
      effects: new Set(chips.effects),
      hideUnavailable: chips.hideUnavailable,
    }),
    [query, chips],
  );
}

interface CommandsListProps {
  agent: CatalogAgent;
  views: readonly CommandView[];
  selected: string | null;
  onSelect: (id: string) => void;
  /** Enter: move the focus to the detail. */
  onOpenDetail: () => void;
  listRef: RefObject<HTMLDivElement | null>;
  /** The data is not current (failed refresh): dimmed. */
  notCurrent: boolean;
}

/** Search + faceted filters + the windowed list grouped by kind (listbox). */
export function CommandsList({ agent, views, selected, onSelect, onOpenDetail, listRef, notCurrent }: CommandsListProps) {
  const m = useMessages().commands;
  // Actions only (stable references): no subscription to the whole store.
  const store = useCommandsStore.getState();
  const filter = useCommandsFilter(agent);
  const focusRequest = useCommandsStore((s) => s.searchFocusRequest);
  const searchRef = useRef<HTMLInputElement>(null);

  // ⌘F / Find menu while this view is shown.
  useEffect(() => {
    if (focusRequest === 0) return;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [focusRequest]);

  const present = useMemo(() => presentValues(views), [views]);
  const counts = useMemo(() => countCommands(views, filter), [views, filter]);
  const visible = useMemo(() => filterCommands(views, filter), [views, filter]);
  const rows = useMemo(() => buildCommandRows(visible), [visible]);
  const order = useMemo(() => commandKeyboardOrder(rows), [rows]);
  const filtering = isFilteringCommands(filter);
  const anyUnavailable = useMemo(() => views.some((v) => v.availability === 'removed' || v.availability === 'requires-newer'), [views]);

  const move = (how: SelectionMove): void => {
    const next = moveCommandSelection(order, selected, how);
    if (next) onSelect(next.id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex max-h-[55%] shrink-0 flex-col gap-1.5 overflow-y-auto border-b border-border-subtle px-2.5 py-2">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-subtle-foreground" />
          <input
            ref={searchRef}
            data-testid="commands-search"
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
                // Enter only moves to the list: nothing is ever run from here.
                event.preventDefault();
                listRef.current?.focus();
                if (!order.some((view) => view.id === selected)) move('first');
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
          {present.kinds.size > 1 || filter.kinds.size > 0 ? (
            <FilterLine label={m.filterBar.kind}>
              {COMMAND_KINDS.filter((kind) => present.kinds.has(kind) || filter.kinds.has(kind)).map((kind) => (
                <FilterChip
                  key={kind}
                  testId={`commands-filter-kind-${kind}`}
                  active={filter.kinds.has(kind)}
                  count={counts.kinds[kind]}
                  onClick={() => store.toggleKind(agent, kind)}
                >
                  {m.kindGroups[kind]}
                </FilterChip>
              ))}
            </FilterLine>
          ) : null}
          <FilterLine label={m.filterBar.category}>
            {COMMAND_CATEGORIES.filter((category) => present.categories.has(category) || filter.categories.has(category)).map((category) => (
              <FilterChip
                key={category}
                testId={`commands-filter-category-${category}`}
                active={filter.categories.has(category)}
                count={counts.categories[category]}
                onClick={() => store.toggleCategory(agent, category)}
              >
                {m.categories[category]}
              </FilterChip>
            ))}
          </FilterLine>
          {present.availabilities.size > 1 || filter.availabilities.size > 0 ? (
            <FilterLine label={m.filterBar.availability}>
              {AVAILABILITY_VALUES.filter((value) => present.availabilities.has(value) || filter.availabilities.has(value)).map((value) => (
                <FilterChip
                  key={value}
                  testId={`commands-filter-availability-${value}`}
                  active={filter.availabilities.has(value)}
                  count={counts.availabilities[value]}
                  onClick={() => store.toggleAvailability(agent, value)}
                >
                  {m.availability[value]}
                </FilterChip>
              ))}
            </FilterLine>
          ) : null}
          {agent !== 'termhub' ? (
            <FilterLine label={m.filterBar.effects}>
              {EFFECT_VALUES.filter((value) => present.effects.has(value) || filter.effects.has(value)).map((value) => (
                <FilterChip
                  key={value}
                  testId={`commands-filter-effect-${value}`}
                  active={filter.effects.has(value)}
                  count={counts.effects[value]}
                  onClick={() => store.toggleEffect(agent, value)}
                >
                  {m.effects[value]}
                </FilterChip>
              ))}
            </FilterLine>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            {anyUnavailable || filter.hideUnavailable ? (
              <span title={m.filterBar.hideUnavailableTitle}>
                <FilterChip
                  testId="commands-filter-hide-unavailable"
                  active={filter.hideUnavailable}
                  count={counts.unavailable}
                  onClick={() => store.toggleHideUnavailable(agent)}
                >
                  {m.filterBar.hideUnavailable}
                </FilterChip>
              </span>
            ) : (
              <span />
            )}
            {filtering ? (
              <button
                type="button"
                data-testid="commands-filter-clear"
                onClick={() => store.clearFilters(agent)}
                className="app-no-drag rounded-sm px-1 text-2xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {m.filterBar.clear}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <p data-testid="commands-empty" data-kind="no-match" className="px-3 py-4 text-sm text-subtle-foreground">
          {m.list.noMatch}
        </p>
      ) : (
        <WindowedList
          rows={rows}
          selected={selected}
          listRef={listRef}
          notCurrent={notCurrent}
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
              // Enter opens the detail: it never runs or inserts the command.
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

interface WindowedListProps {
  rows: readonly CommandRow[];
  selected: string | null;
  listRef: RefObject<HTMLDivElement | null>;
  notCurrent: boolean;
  onSelect: (id: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/** In-house windowing (same approach as Skills and Changes): fixed-height rows, only the visible slice is in the DOM. */
function WindowedList({ rows, selected, listRef, notCurrent, onSelect, onKeyDown }: WindowedListProps) {
  const m = useMessages().commands;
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

  const selectedIndex = selected === null ? -1 : rows.findIndex((row) => row.type === 'entry' && row.view.id === selected);

  // Keep the selection in view (keyboard moves, related links).
  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node || selectedIndex < 0) return;
    const next = scrollToRow(selectedIndex, ROW_HEIGHT, node.scrollTop, node.clientHeight);
    if (next !== node.scrollTop) node.scrollTop = next;
    // Only when the selection itself changes, not on every refresh.
  }, [selected]);

  const { start, end } = visibleRange(rows.length, ROW_HEIGHT, scrollTop, height);
  const activeId = selectedIndex >= start && selectedIndex < end ? `commands-row-${selectedIndex}` : undefined;

  return (
    <div
      ref={listRef}
      role="listbox"
      tabIndex={0}
      aria-label={m.list.label}
      aria-activedescendant={activeId}
      data-testid="commands-list"
      data-count={rows.filter((row) => row.type === 'entry').length}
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
            return (
              <div
                key={`group:${row.kind}`}
                role="presentation"
                data-testid={`commands-group-${row.kind}`}
                data-count={row.count}
                style={style}
                className="absolute inset-x-0 flex items-center gap-1.5 bg-background px-2.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase"
              >
                <span className="truncate">{m.kindGroups[row.kind]}</span>
                <span className="font-mono font-normal text-subtle-foreground tabular-nums">{row.count}</span>
              </div>
            );
          }
          return (
            <EntryRow
              key={`entry:${row.view.id}`}
              id={`commands-row-${index}`}
              view={row.view}
              selected={index === selectedIndex}
              style={style}
              onSelect={() => {
                onSelect(row.view.id);
                listRef.current?.focus();
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

const WARNING_ICON: Record<WarningEffect, typeof Trash2> = {
  destructive: Trash2,
  permissions: ShieldAlert,
  account: UserRound,
};

interface EntryRowProps {
  id: string;
  view: CommandView;
  selected: boolean;
  style: { top: number; height: number };
  onSelect: () => void;
}

function EntryRow({ id, view, selected, style, onSelect }: EntryRowProps) {
  const m = useMessages().commands;
  const entry = view.item.type === 'agent' ? view.item.entry : null;
  const warnings = warningEffects(view.effects);
  const unavailable = view.availability === 'removed' || view.availability === 'requires-newer';
  // The short syntax: what follows the name (e.g. `<path>` of `/add-dir <path>`), else the whole syntax.
  const short = view.syntax.startsWith(view.name) ? view.syntax.slice(view.name.length).trim() : view.syntax;
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      data-testid="commands-row"
      data-id={view.id}
      data-name={view.name}
      data-agent={view.agent}
      data-kind={view.kind}
      data-category={view.category}
      data-availability={view.availability}
      data-doc-status={entry?.docStatus ?? 'termhub'}
      data-local={entry?.local ?? 'termhub'}
      data-effects={effectValuesOf(view).join(' ')}
      data-selected={selected ? 'true' : 'false'}
      title={view.summary ? `${view.name} — ${view.summary}` : view.name}
      style={style}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={cn(
        'absolute inset-x-0 flex cursor-default items-center gap-2 pr-2.5 pl-4 text-xs',
        selected ? 'bg-primary/14 text-foreground' : 'text-foreground/85 hover:bg-surface-2',
        unavailable && !selected && 'text-foreground/55',
      )}
    >
      {selected ? <span aria-hidden className="absolute top-1 bottom-1 left-0 w-0.5 rounded-full bg-primary" /> : null}
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className={cn('shrink-0 truncate font-mono font-medium', view.availability === 'removed' && 'line-through decoration-foreground/40')}>
          {view.name}
        </span>
        {short ? <span className="min-w-0 truncate font-mono text-2xs text-subtle-foreground">{short}</span> : null}
      </span>
      {warnings.map((effect) => {
        const Icon = WARNING_ICON[effect];
        return (
          <span key={effect} role="img" aria-label={m.effectWarnings[effect]} title={m.effectWarnings[effect]} data-testid={`commands-row-warning-${effect}`} className="shrink-0">
            <Icon aria-hidden className={cn('size-3.5', effect === 'destructive' ? 'text-destructive' : 'text-warning')} />
          </span>
        );
      })}
      {view.maturity ? (
        <Chip tone={view.maturity === 'deprecated' ? 'warning' : 'neutral'} testId="commands-row-maturity">
          {m.maturities[view.maturity]}
        </Chip>
      ) : null}
      {view.availability === 'detected-undocumented' ? <AlertTriangle aria-hidden className="size-3 shrink-0 text-warning" /> : null}
      <Chip tone={availabilityTone(view.availability)} title={m.availabilityExplanations[view.availability]} testId="commands-row-availability">
        {m.availability[view.availability]}
      </Chip>
    </div>
  );
}
