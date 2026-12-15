/**
 * Pure matching and ranking for the global search palette (Cmd+K).
 * No React, no store: unit tested in `palette-search.test.ts`.
 *
 * Matching is case-insensitive and token based: the query is split on
 * whitespace and EVERY token must match at least one field of the entry
 * (name, then secondary fields such as path / project / agent). A token
 * matches a field by substring, or, on the name only, as a subsequence
 * ("fuzzy-ish": `api` matches "Api Server", `asv` matches "Api SerVer").
 */

import {
  PALETTE_KIND_CAPS,
  PALETTE_KIND_ORDER,
  PALETTE_TOTAL_LIMIT,
  parsePaletteQuery,
  IN_SESSION_COMMAND_KINDS,
  type PaletteKind,
  type PaletteSource,
  type PaletteVerification,
} from './palette-contract';

// The kinds and their order live in the frozen contract (Phase 5); re-exported for existing importers.
export { PALETTE_KIND_ORDER };
export type { PaletteKind };

export interface PaletteEntry {
  kind: PaletteKind;
  /** Stable id within its kind (session id, tmux name, project id, action id). */
  id: string;
  /** Primary label, matched with the highest weight. */
  name: string;
  /** Secondary searchable fields (path, project name, agent label…). */
  fields: readonly string[];
  /** Live sessions rank before ended ones at equal score. */
  live?: boolean;
  /** Phase 5 kinds: alternative names (aliases), matched like the name. */
  aliases?: readonly string[];
  /** Phase 5 agent commands: the catalog kind (slash-command, cli-option…). */
  commandKind?: string;
  /** Phase 5 kinds: where the result comes from, and how verified it is. */
  source?: PaletteSource;
  verification?: PaletteVerification;
}

export interface RankedEntry<T extends PaletteEntry> {
  entry: T;
  score: number;
}

export function tokenize(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

/** `needle` characters appear in order in `haystack` (both lower-cased). */
export function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (haystack[j] === needle[i]) i += 1;
  }
  return i === needle.length;
}

const WORD_BOUNDARY = /[\s/\\_\-.:]/;

/** Score of one token against the name (0 = no match). */
function scoreName(token: string, name: string): number {
  if (name === token) return 100;
  if (name.startsWith(token)) return 80;
  const index = name.indexOf(token);
  if (index > 0) {
    const before = name[index - 1] ?? '';
    return WORD_BOUNDARY.test(before) ? 65 : 50;
  }
  if (token.length >= 2 && isSubsequence(token, name)) return 20;
  return 0;
}

/** Score of one token against a secondary field (0 = no match). */
function scoreField(token: string, field: string): number {
  const index = field.indexOf(token);
  if (index === -1) return 0;
  if (index === 0) return 35;
  const before = field[index - 1] ?? '';
  return WORD_BOUNDARY.test(before) ? 30 : 25;
}

/**
 * Score of an entry for the given tokens, or null when one token matches
 * nothing. An empty token list matches everything with score 0.
 */
export function scoreEntry(entry: PaletteEntry, tokens: readonly string[]): number | null {
  const fields = entry.fields.map((field) => field.toLowerCase());
  // Syntax kinds (`/compact`, `--add-dir`): the leading slash / dashes are ignored on the entry
  // side too, for the name and the aliases (the ORIGINAL syntax is what gets copied).
  const names = [entry.name, ...(entry.aliases ?? [])].map((n) => (hasSyntaxName(entry.kind) ? stripSyntaxPrefix(n) : n).toLowerCase());
  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const name of names) best = Math.max(best, scoreName(token, name));
    for (const field of fields) best = Math.max(best, scoreField(token, field));
    if (best === 0) return null;
    total += best;
  }
  return total;
}

/** Kinds whose names carry a syntax prefix (`/`, `--`, `-`) or `$`. */
function hasSyntaxName(kind: PaletteKind): boolean {
  return kind === 'agent-command' || kind === 'skill';
}

/** `/compact` -> `compact`, `--add-dir` -> `add-dir`, `-p` -> `p`, `$deploy` -> `deploy`. */
export function stripSyntaxPrefix(name: string): string {
  return name.replace(/^[/$]+/, '').replace(/^-+/, '');
}

/**
 * Filters and ranks entries: score desc, then kind (sessions, unlinked,
 * projects, actions), then live before not live, then the input order
 * (stable). With an empty query every entry is kept in that kind order.
 */
export function rankEntries<T extends PaletteEntry>(
  entries: readonly T[],
  query: string,
  limit = PALETTE_TOTAL_LIMIT,
): RankedEntry<T>[] {
  const tokens = tokenize(query);
  const ranked: (RankedEntry<T> & { index: number })[] = [];
  entries.forEach((entry, index) => {
    const score = scoreEntry(entry, tokens);
    if (score !== null) ranked.push({ entry, score, index });
  });
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      PALETTE_KIND_ORDER[a.entry.kind] - PALETTE_KIND_ORDER[b.entry.kind] ||
      Number(b.entry.live ?? false) - Number(a.entry.live ?? false) ||
      a.index - b.index,
  );
  return ranked.slice(0, limit).map(({ entry, score }) => ({ entry, score }));
}

/** Next selected index for Up/Down (wraps around); -1 when the list is empty. */
export function moveSelection(current: number, delta: number, count: number): number {
  if (count === 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return (((current + delta) % count) + count) % count;
}

// ---------------------------------------------------------------------------
// Phase 5: scopes, caps, hidden count
// ---------------------------------------------------------------------------

/** Kinds that only appear once the user types (never in the empty-query listing). */
const SEARCH_ONLY_KINDS: ReadonlySet<PaletteKind> = new Set<PaletteKind>(['agent-command', 'skill', 'settings-section']);

export interface PaletteSearchResult<T extends PaletteEntry> {
  results: T[];
  /** Matching entries not shown (kind cap or overflow of the total limit). */
  hiddenCount: number;
}

function isExactMatch(entry: PaletteEntry, text: string): boolean {
  if (text === '') return false;
  const wanted = stripSyntaxPrefix(text.toLowerCase());
  return [entry.name, ...(entry.aliases ?? [])].some((n) => stripSyntaxPrefix(n.toLowerCase()) === wanted);
}

function inScope(entry: PaletteEntry, scope: 'all' | 'in-session' | 'options'): boolean {
  if (scope === 'all') return true;
  if (entry.kind === 'skill') return scope === 'in-session';
  if (entry.kind !== 'agent-command') return false;
  if (scope === 'options') return entry.commandKind === 'cli-option';
  return (IN_SESSION_COMMAND_KINDS as readonly string[]).includes(entry.commandKind ?? '');
}

/**
 * Palette search: prefix scope (`/`, `-`), ranking over ALL matching entries,
 * then the per-kind caps (scope `all` with a text only; exact matches are
 * exempt), then the total limit. Stable. The empty query lists the existing
 * kinds only (agent commands, skills and settings sections never appear
 * without a query).
 */
export function searchPalette<T extends PaletteEntry>(
  entries: readonly T[],
  query: string,
  limit = PALETTE_TOTAL_LIMIT,
): PaletteSearchResult<T> {
  const { scope, text } = parsePaletteQuery(query);
  const pool = entries.filter((entry) => inScope(entry, scope) && !(scope === 'all' && text === '' && SEARCH_ONLY_KINDS.has(entry.kind)));
  const ranked = rankEntries(pool, text, Number.POSITIVE_INFINITY).map((r) => r.entry);
  const capped = scope === 'all' && text !== '';
  const counts = new Map<PaletteKind, number>();
  const kept: T[] = [];
  for (const entry of ranked) {
    const cap = capped ? PALETTE_KIND_CAPS[entry.kind] : undefined;
    if (cap !== undefined && !isExactMatch(entry, text)) {
      const seen = counts.get(entry.kind) ?? 0;
      if (seen >= cap) continue;
      counts.set(entry.kind, seen + 1);
    }
    kept.push(entry);
  }
  const results = kept.slice(0, limit);
  return { results, hiddenCount: ranked.length - results.length };
}
