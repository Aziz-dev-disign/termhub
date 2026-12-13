import type { RemovedSkill, SkillAgent, SkillEntry, SkillScope } from '@termhub/shared';
import { SKILL_AGENTS, SKILL_SCOPES } from '@termhub/shared/skills';

// Relative imports only: unit-tested without the `@renderer` alias.
import { searchTokens, type SelectionMove } from './changes-filter';

/**
 * Pure helpers of the Skills Explorer list (Agent Intelligence phase 2):
 * stable keys, token search, faceted filters with counts, grouping by agent
 * then scope, and the keyboard order. No React, no IPC.
 */

/**
 * Identity of a skill across scans: agent | format | path. Entry ids (`k<n>`)
 * are only valid inside one scan. `|` may occur in a path, but agent and
 * format never contain it, so the first two separators are unambiguous.
 */
export type SkillKey = string;

export function skillKeyOf(entry: Pick<SkillEntry, 'agent' | 'format' | 'path'>): SkillKey {
  return `${entry.agent}|${entry.format}|${entry.path}`;
}

export function findSkill(entries: readonly SkillEntry[], key: SkillKey | null): SkillEntry | null {
  if (key === null) return null;
  return entries.find((e) => skillKeyOf(e) === key) ?? null;
}

/** ok: no warning; warning: readable with warnings; error: not ok (malformed, unreadable, too large, binary). */
export type StateClass = 'ok' | 'warning' | 'error';
export const STATE_CLASSES: readonly StateClass[] = ['ok', 'warning', 'error'];

export function stateClassOf(entry: Pick<SkillEntry, 'state' | 'warnings'>): StateClass {
  if (entry.state !== 'ok') return 'error';
  return entry.warnings.length > 0 ? 'warning' : 'ok';
}

/** Change filter: `removed` selects the "Removed since last indexing" section. */
export type ChangeFilter = 'new' | 'modified' | 'removed';
export const CHANGE_FILTERS: readonly ChangeFilter[] = ['new', 'modified', 'removed'];

/** Same invocation name as another entry of the agent, or shadowed by one. */
export function isDuplicate(entry: Pick<SkillEntry, 'duplicateOf' | 'shadowedBy'>): boolean {
  return entry.duplicateOf.length > 0 || entry.shadowedBy !== null;
}

export function matchesSkillSearch(
  entry: Pick<SkillEntry, 'name' | 'description' | 'path'> & { invocation?: string | null },
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return true;
  const haystack = `${entry.name}\n${entry.invocation ?? ''}\n${entry.description ?? ''}\n${entry.path}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export interface SkillsFilter {
  query: string;
  /** Empty set: no restriction on that dimension. */
  agents: ReadonlySet<SkillAgent>;
  scopes: ReadonlySet<SkillScope>;
  states: ReadonlySet<StateClass>;
  changes: ReadonlySet<ChangeFilter>;
  duplicates: boolean;
}

export const NO_FILTER: SkillsFilter = {
  query: '',
  agents: new Set(),
  scopes: new Set(),
  states: new Set(),
  changes: new Set(),
  duplicates: false,
};

type Dimension = 'agents' | 'scopes' | 'states' | 'changes' | 'duplicates';

/** Entry matches every dimension of `filter` except `skip` (faceted counts). */
function entryMatches(entry: SkillEntry, filter: SkillsFilter, tokens: readonly string[], skip?: Dimension): boolean {
  if (!matchesSkillSearch(entry, tokens)) return false;
  if (skip !== 'agents' && filter.agents.size > 0 && !filter.agents.has(entry.agent)) return false;
  if (skip !== 'scopes' && filter.scopes.size > 0 && !filter.scopes.has(entry.scope)) return false;
  if (skip !== 'states' && filter.states.size > 0 && !filter.states.has(stateClassOf(entry))) return false;
  if (skip !== 'changes' && filter.changes.size > 0) {
    if (entry.change === 'unchanged' || !filter.changes.has(entry.change)) return false;
  }
  if (skip !== 'duplicates' && filter.duplicates && !isDuplicate(entry)) return false;
  return true;
}

/**
 * Removed skills have no state, warnings or duplicates: a state or duplicates
 * filter hides the section; a change filter shows it only with `removed`.
 */
function removedMatches(item: RemovedSkill, filter: SkillsFilter, tokens: readonly string[], skip?: Dimension): boolean {
  if (!matchesSkillSearch({ name: item.name, description: null, path: item.path }, tokens)) return false;
  if (skip !== 'agents' && filter.agents.size > 0 && !filter.agents.has(item.agent)) return false;
  if (skip !== 'scopes' && filter.scopes.size > 0 && !filter.scopes.has(item.scope)) return false;
  if (skip !== 'states' && filter.states.size > 0) return false;
  if (skip !== 'changes' && filter.changes.size > 0 && !filter.changes.has('removed')) return false;
  if (skip !== 'duplicates' && filter.duplicates) return false;
  return true;
}

export function filterSkills(entries: readonly SkillEntry[], filter: SkillsFilter): SkillEntry[] {
  const tokens = searchTokens(filter.query);
  return entries.filter((entry) => entryMatches(entry, filter, tokens));
}

export function filterRemoved(removed: readonly RemovedSkill[], filter: SkillsFilter): RemovedSkill[] {
  const tokens = searchTokens(filter.query);
  return removed.filter((item) => removedMatches(item, filter, tokens));
}

export interface SkillsCounts {
  agents: Record<SkillAgent, number>;
  scopes: Record<SkillScope, number>;
  states: Record<StateClass, number>;
  changes: Record<ChangeFilter, number>;
  duplicates: number;
}

function zeros<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
}

/**
 * Faceted counts: for each chip, the entries that would be shown with the
 * search and every OTHER dimension applied (so a chip says what it adds).
 */
export function countSkills(entries: readonly SkillEntry[], removed: readonly RemovedSkill[], filter: SkillsFilter): SkillsCounts {
  const tokens = searchTokens(filter.query);
  const counts: SkillsCounts = {
    agents: zeros(SKILL_AGENTS),
    scopes: zeros(SKILL_SCOPES),
    states: zeros(STATE_CLASSES),
    changes: zeros(CHANGE_FILTERS),
    duplicates: 0,
  };
  for (const entry of entries) {
    if (entryMatches(entry, filter, tokens, 'agents')) counts.agents[entry.agent] += 1;
    if (entryMatches(entry, filter, tokens, 'scopes')) counts.scopes[entry.scope] += 1;
    if (entryMatches(entry, filter, tokens, 'states')) counts.states[stateClassOf(entry)] += 1;
    if (entry.change !== 'unchanged' && entryMatches(entry, filter, tokens, 'changes')) counts.changes[entry.change] += 1;
    if (isDuplicate(entry) && entryMatches(entry, filter, tokens, 'duplicates')) counts.duplicates += 1;
  }
  // Removed skills only count for the `removed` chip (they are not current skills).
  for (const item of removed) {
    if (removedMatches(item, filter, tokens, 'changes')) counts.changes.removed += 1;
  }
  return counts;
}

export function isFiltering(filter: SkillsFilter): boolean {
  return (
    filter.query.trim().length > 0 ||
    filter.agents.size > 0 ||
    filter.scopes.size > 0 ||
    filter.states.size > 0 ||
    filter.changes.size > 0 ||
    filter.duplicates
  );
}

/** Rows of the windowed list: agent header, scope sub-header, entries. */
export type SkillRow =
  | { type: 'agent'; agent: SkillAgent; count: number }
  | { type: 'scope'; agent: SkillAgent; scope: SkillScope; count: number }
  | { type: 'entry'; entry: SkillEntry };

function byName(a: SkillEntry, b: SkillEntry): number {
  const name = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  return name !== 0 ? name : a.path.localeCompare(b.path);
}

/** Grouped by agent (SKILL_AGENTS order) then scope (SKILL_SCOPES order, i.e. Claude's precedence); by name inside. */
export function buildSkillRows(entries: readonly SkillEntry[]): SkillRow[] {
  const rows: SkillRow[] = [];
  for (const agent of SKILL_AGENTS) {
    const ofAgent = entries.filter((e) => e.agent === agent);
    if (ofAgent.length === 0) continue;
    rows.push({ type: 'agent', agent, count: ofAgent.length });
    for (const scope of SKILL_SCOPES) {
      const ofScope = ofAgent.filter((e) => e.scope === scope).sort(byName);
      if (ofScope.length === 0) continue;
      rows.push({ type: 'scope', agent, scope, count: ofScope.length });
      for (const entry of ofScope) rows.push({ type: 'entry', entry });
    }
  }
  return rows;
}

export function skillKeyboardOrder(rows: readonly SkillRow[]): SkillEntry[] {
  return rows.flatMap((row) => (row.type === 'entry' ? [row.entry] : []));
}

/** Entry after a keyboard move (no wrap); without a current selection, down/first → first, up/last → last. */
export function moveSkillSelection(order: readonly SkillEntry[], current: SkillKey | null, move: SelectionMove): SkillEntry | null {
  if (order.length === 0) return null;
  if (move === 'first') return order[0] ?? null;
  if (move === 'last') return order[order.length - 1] ?? null;
  const index = current ? order.findIndex((e) => skillKeyOf(e) === current) : -1;
  if (index < 0) return (move === 1 ? order[0] : order[order.length - 1]) ?? null;
  return order[Math.min(order.length - 1, Math.max(0, index + move))] ?? null;
}

export function skillRowIndexOf(rows: readonly SkillRow[], key: SkillKey | null): number {
  if (key === null) return -1;
  return rows.findIndex((row) => row.type === 'entry' && skillKeyOf(row.entry) === key);
}
