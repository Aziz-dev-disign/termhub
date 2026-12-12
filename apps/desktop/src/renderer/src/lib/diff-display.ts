import type { ChangeEntry, DiffBase, DiffHunk, DiffLine, FileDiff } from '@termhub/shared';

/**
 * Pure helpers of the File Changes Explorer diff viewer (Agent Intelligence
 * phase 1): copied hunk text, line-number gutters, base labels and summaries.
 * No React, no IPC. Relative imports only (unit-tested without aliases).
 */

/** A diff that describes the file (not `stale` / `cancelled`, which only ask to list again / are ignored). */
export type ShownDiff = Exclude<FileDiff, { kind: 'stale' } | { kind: 'cancelled' }>;

/**
 * Text copied by "Copy hunk": every context, removed and added line, in
 * order, WITHOUT the +/-/space prefixes and without the "\ No newline"
 * markers. Lines cut by Main (`cut`) are copied as received (shortened).
 */
export function hunkCopyText(hunk: Pick<DiffHunk, 'lines'>): string {
  return hunk.lines
    .flatMap((line) => (line.t === '\\' ? [] : [line.text]))
    .join('\n');
}

/** Gutter text of a line number ('' when the line has none on that side). */
export function formatLineNumber(n: number | null | undefined): string {
  return n === null || n === undefined ? '' : String(n);
}

/** Width, in characters, of the widest line number of the diff (at least 2). */
export function gutterDigits(hunks: readonly Pick<DiffHunk, 'lines'>[]): number {
  let max = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.t === '\\') continue;
      max = Math.max(max, line.old ?? 0, line.new ?? 0);
    }
  }
  return Math.max(2, String(max).length);
}

/** Displayed text of a line: a cut line ends with "…". */
export function lineDisplayText(line: DiffLine): string {
  if (line.t === '\\') return line.text;
  return line.cut ? `${line.text}…` : line.text;
}

/** `data-type` of a rendered line. */
export function lineType(line: DiffLine): 'context' | 'added' | 'removed' | 'no-newline' {
  switch (line.t) {
    case '+':
      return 'added';
    case '-':
      return 'removed';
    case '\\':
      return 'no-newline';
    default:
      return 'context';
  }
}

/**
 * What the diff compares, as a message key (+ its argument). The caller
 * localizes it: the helpers stay language-free.
 */
export type BaseLabel =
  | { key: 'indexVsHead'; oid: string }
  | { key: 'indexVsEmpty' }
  | { key: 'worktreeVsIndex' }
  | { key: 'untracked' };

const SHORT_OID = 7;

export function baseLabel(base: DiffBase): BaseLabel {
  switch (base.kind) {
    case 'index-vs-head':
      return base.headOid ? { key: 'indexVsHead', oid: base.headOid.slice(0, SHORT_OID) } : { key: 'indexVsEmpty' };
    case 'worktree-vs-index':
      return { key: 'worktreeVsIndex' };
    case 'untracked':
      return { key: 'untracked' };
  }
}

/** `data-base` of the viewer (QA contract). */
export function baseAttribute(base: DiffBase | null): string | undefined {
  return base ? base.kind : undefined;
}

export interface DiffSummary {
  added: number;
  deleted: number;
  hunks: number;
}

/** Added / removed line counts of a text diff (as rendered, so a truncated diff counts what is shown). */
export function diffSummary(hunks: readonly Pick<DiffHunk, 'lines'>[]): DiffSummary {
  let added = 0;
  let deleted = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.t === '+') added += 1;
      else if (line.t === '-') deleted += 1;
    }
  }
  return { added, deleted, hunks: hunks.length };
}

/** `data-kind` of the viewer: the diff kind, or `loading` while nothing is shown yet. */
export type ViewerKind = ShownDiff['kind'] | 'loading';

/** The base of a shown diff, when it has one (conflicts and errors do not). */
export function diffBase(diff: ShownDiff | null): DiffBase | null {
  if (!diff) return null;
  return diff.kind === 'text' || diff.kind === 'binary' || diff.kind === 'too-large' ? diff.base : null;
}

/**
 * Reveal in Finder only makes sense for a file present on disk: not for a
 * deleted file (staged or unstaged deletion) nor a conflict deleted on both
 * sides. Main still checks (NOT_ON_DISK) and the error is shown inline.
 */
export function canReveal(entry: Pick<ChangeEntry, 'kind' | 'conflict'>): boolean {
  return entry.kind !== 'deleted' && entry.conflict !== 'both-deleted';
}

/** Absolute path of an entry (display / clipboard only): the repository root joined with the relative path. */
export function absolutePath(root: string, path: string): string {
  return root.endsWith('/') ? `${root}${path}` : `${root}/${path}`;
}

/** "1.2 MB"-style size; null when unknown. */
export function formatBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
