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

export type PaletteKind = 'session' | 'unlinked' | 'project' | 'action';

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
}

export interface RankedEntry<T extends PaletteEntry> {
  entry: T;
  score: number;
}

/** Order of the kinds at equal score (and in the empty-query listing). */
export const PALETTE_KIND_ORDER: Record<PaletteKind, number> = {
  session: 0,
  unlinked: 1,
  project: 2,
  action: 3,
};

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
  const name = entry.name.toLowerCase();
  const fields = entry.fields.map((field) => field.toLowerCase());
  let total = 0;
  for (const token of tokens) {
    let best = scoreName(token, name);
    for (const field of fields) best = Math.max(best, scoreField(token, field));
    if (best === 0) return null;
    total += best;
  }
  return total;
}

/**
 * Filters and ranks entries: score desc, then kind (sessions, unlinked,
 * projects, actions), then live before not live, then the input order
 * (stable). With an empty query every entry is kept in that kind order.
 */
export function rankEntries<T extends PaletteEntry>(
  entries: readonly T[],
  query: string,
  limit = 50,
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
