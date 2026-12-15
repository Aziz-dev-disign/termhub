import type {
  CatalogAgent,
  CommandAvailability,
  CommandCategory,
  CommandEffect,
  CommandKind,
  CommandMaturity,
  ResolvedCommand,
} from '@termhub/shared';
import type { Language } from '@termhub/shared/language';
import { COMMAND_AVAILABILITIES, COMMAND_CATEGORIES, COMMAND_EFFECTS, COMMAND_KINDS } from '@termhub/shared/commands';

// Relative imports only: unit-tested without the `@renderer` alias.
import { searchTokens, type SelectionMove } from './changes-filter';
import type { TermHubAction } from './termhub-actions';

/**
 * Pure helpers of the Agents › Commands list (Agent Intelligence phase 3):
 * one view model for agent entries and TermHub actions, token search,
 * faceted filters with counts (AND across dimensions, OR inside one), the
 * rows grouped by kind and the keyboard order. No React, no IPC.
 */

/** Availability filter values: the derived availability, plus TermHub's own actions. */
export type AvailabilityValue = CommandAvailability | 'termhub-action';
export const AVAILABILITY_VALUES: readonly AvailabilityValue[] = [...COMMAND_AVAILABILITIES, 'termhub-action'];

/** Effects filter values: `undocumented` = the entry documents no effect (never "safe"). */
export type EffectValue = CommandEffect | 'undocumented';
export const EFFECT_VALUES: readonly EffectValue[] = [...COMMAND_EFFECTS, 'undocumented'];

/** Availabilities the "hide unavailable" toggle hides. */
export const UNAVAILABLE: ReadonlySet<AvailabilityValue> = new Set<AvailabilityValue>(['removed', 'requires-newer']);

export interface CommandView {
  /** Stable id (catalog id, or `th.<action>`): the selection key across listings. */
  id: string;
  agent: CatalogAgent;
  kind: CommandKind;
  category: CommandCategory;
  availability: AvailabilityValue;
  effects: readonly CommandEffect[];
  name: string;
  aliases: readonly string[];
  /** Agents: the documented syntax. TermHub: the shortcut ('' when none). */
  syntax: string;
  /**
   * Summary in the interface language. A detected-undocumented entry has
   * none: this is then its local help line (plain text), shown as such.
   */
  summary: string;
  /** Extra search words (TermHub: the palette keywords). */
  keywords: readonly string[];
  maturity: CommandMaturity | null;
  item: { type: 'agent'; entry: ResolvedCommand } | { type: 'termhub'; action: TermHubAction };
}

export function agentCommandView(entry: ResolvedCommand, language: Language): CommandView {
  return {
    id: entry.id,
    agent: entry.agent,
    kind: entry.kind,
    category: entry.category,
    availability: entry.availability,
    effects: [...new Set(entry.effects.map((effect) => effect.kind))],
    name: entry.name,
    aliases: entry.aliases,
    syntax: entry.syntax,
    summary: entry.summary ? entry.summary[language] : (entry.localEvidence?.description ?? ''),
    keywords: [],
    maturity: entry.maturity,
    item: { type: 'agent', entry },
  };
}

export function termhubCommandView(action: TermHubAction): CommandView {
  return {
    id: action.id,
    agent: 'termhub',
    kind: 'termhub-action',
    category: action.category,
    availability: 'termhub-action',
    effects: [],
    name: action.name,
    aliases: [],
    syntax: action.shortcut,
    summary: action.summary,
    keywords: action.keywords,
    maturity: null,
    item: { type: 'termhub', action },
  };
}

export function findCommand(views: readonly CommandView[], id: string | null): CommandView | null {
  if (id === null) return null;
  return views.find((view) => view.id === id) ?? null;
}

/** The effect values of an entry: its effects, or `undocumented` when it lists none. */
export function effectValuesOf(view: Pick<CommandView, 'effects'>): EffectValue[] {
  return view.effects.length > 0 ? [...view.effects] : ['undocumented'];
}

/** Every token must occur in the name, an alias, the summary, the syntax or a keyword. */
export function matchesCommandSearch(view: CommandView, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = [view.name, ...view.aliases, view.summary, view.syntax, ...view.keywords].join('\n').toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export interface CommandsFilter {
  query: string;
  /** Empty set: no restriction on that dimension. */
  kinds: ReadonlySet<CommandKind>;
  categories: ReadonlySet<CommandCategory>;
  availabilities: ReadonlySet<AvailabilityValue>;
  effects: ReadonlySet<EffectValue>;
  /** Hides `removed` and `requires-newer` entries. */
  hideUnavailable: boolean;
}

export const NO_COMMANDS_FILTER: CommandsFilter = {
  query: '',
  kinds: new Set(),
  categories: new Set(),
  availabilities: new Set(),
  effects: new Set(),
  hideUnavailable: false,
};

type Dimension = 'kinds' | 'categories' | 'availabilities' | 'effects' | 'hide';

function viewMatches(view: CommandView, filter: CommandsFilter, tokens: readonly string[], skip?: Dimension): boolean {
  if (!matchesCommandSearch(view, tokens)) return false;
  if (skip !== 'kinds' && filter.kinds.size > 0 && !filter.kinds.has(view.kind)) return false;
  if (skip !== 'categories' && filter.categories.size > 0 && !filter.categories.has(view.category)) return false;
  if (skip !== 'availabilities' && filter.availabilities.size > 0 && !filter.availabilities.has(view.availability)) return false;
  if (skip !== 'effects' && filter.effects.size > 0 && !effectValuesOf(view).some((effect) => filter.effects.has(effect))) return false;
  if (skip !== 'hide' && filter.hideUnavailable && UNAVAILABLE.has(view.availability)) return false;
  return true;
}

export function filterCommands(views: readonly CommandView[], filter: CommandsFilter): CommandView[] {
  const tokens = searchTokens(filter.query);
  return views.filter((view) => viewMatches(view, filter, tokens));
}

export interface CommandsCounts {
  kinds: Record<CommandKind, number>;
  categories: Record<CommandCategory, number>;
  availabilities: Record<AvailabilityValue, number>;
  effects: Record<EffectValue, number>;
  /** Entries the "hide unavailable" toggle hides (with every other filter applied). */
  unavailable: number;
}

function zeros<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
}

/**
 * Faceted counts: for each chip, the entries shown with the search and every
 * OTHER dimension applied (a chip says what it would show).
 */
export function countCommands(views: readonly CommandView[], filter: CommandsFilter): CommandsCounts {
  const tokens = searchTokens(filter.query);
  const counts: CommandsCounts = {
    kinds: zeros(COMMAND_KINDS),
    categories: zeros(COMMAND_CATEGORIES),
    availabilities: zeros(AVAILABILITY_VALUES),
    effects: zeros(EFFECT_VALUES),
    unavailable: 0,
  };
  for (const view of views) {
    if (viewMatches(view, filter, tokens, 'kinds')) counts.kinds[view.kind] += 1;
    if (viewMatches(view, filter, tokens, 'categories')) counts.categories[view.category] += 1;
    if (viewMatches(view, filter, tokens, 'availabilities')) counts.availabilities[view.availability] += 1;
    if (viewMatches(view, filter, tokens, 'effects')) for (const effect of effectValuesOf(view)) counts.effects[effect] += 1;
    if (UNAVAILABLE.has(view.availability) && viewMatches(view, filter, tokens, 'hide')) counts.unavailable += 1;
  }
  return counts;
}

export function isFilteringCommands(filter: CommandsFilter): boolean {
  return (
    filter.query.trim().length > 0 ||
    filter.kinds.size > 0 ||
    filter.categories.size > 0 ||
    filter.availabilities.size > 0 ||
    filter.effects.size > 0 ||
    filter.hideUnavailable
  );
}

/** Values of one dimension present in the listing (chips are shown for these, plus active ones). */
export function presentValues(views: readonly CommandView[]): {
  kinds: Set<CommandKind>;
  categories: Set<CommandCategory>;
  availabilities: Set<AvailabilityValue>;
  effects: Set<EffectValue>;
} {
  const out = { kinds: new Set<CommandKind>(), categories: new Set<CommandCategory>(), availabilities: new Set<AvailabilityValue>(), effects: new Set<EffectValue>() };
  for (const view of views) {
    out.kinds.add(view.kind);
    out.categories.add(view.category);
    out.availabilities.add(view.availability);
    for (const effect of effectValuesOf(view)) out.effects.add(effect);
  }
  return out;
}

/** Rows of the windowed list: a header per kind, then its entries. */
export type CommandRow = { type: 'group'; kind: CommandKind; count: number } | { type: 'entry'; view: CommandView };

/** Name without its leading `-` / `/` (sorting `--add-dir` with `add`, `/compact` with `compact`). */
function sortName(name: string): string {
  return name.replace(/^[-/]+/, '');
}

function byName(a: CommandView, b: CommandView): number {
  const name = sortName(a.name).localeCompare(sortName(b.name), undefined, { sensitivity: 'base' });
  return name !== 0 ? name : a.id.localeCompare(b.id);
}

/** Grouped by kind (COMMAND_KINDS order: CLI commands, options, slash commands, skills, workflows, TermHub actions); by name inside. */
export function buildCommandRows(views: readonly CommandView[]): CommandRow[] {
  const rows: CommandRow[] = [];
  for (const kind of COMMAND_KINDS) {
    const ofKind = views.filter((view) => view.kind === kind);
    if (ofKind.length === 0) continue;
    // TermHub actions keep the palette order (already meaningful); catalog entries are sorted.
    const sorted = kind === 'termhub-action' ? ofKind : [...ofKind].sort(byName);
    rows.push({ type: 'group', kind, count: sorted.length });
    for (const view of sorted) rows.push({ type: 'entry', view });
  }
  return rows;
}

export function commandKeyboardOrder(rows: readonly CommandRow[]): CommandView[] {
  return rows.flatMap((row) => (row.type === 'entry' ? [row.view] : []));
}

/** Entry after a keyboard move (no wrap); without a current selection, down/first → first, up/last → last. */
export function moveCommandSelection(order: readonly CommandView[], current: string | null, move: SelectionMove): CommandView | null {
  if (order.length === 0) return null;
  if (move === 'first') return order[0] ?? null;
  if (move === 'last') return order[order.length - 1] ?? null;
  const index = current ? order.findIndex((view) => view.id === current) : -1;
  if (index < 0) return (move === 1 ? order[0] : order[order.length - 1]) ?? null;
  return order[Math.min(order.length - 1, Math.max(0, index + move))] ?? null;
}
