import { z } from 'zod';

/**
 * Agent Intelligence phase 1 — File Changes Explorer (READ-ONLY).
 * Frozen contract (Tech Lead). See docs/AGENT_INTELLIGENCE_PHASE1_PLAN.md.
 *
 * Invariants:
 * - No request carries a path. Main resolves the project's directory and
 *   designates a file by an entry id of a scan it produced itself; diff and
 *   reveal only accept (scanId, entryId) pairs Main still holds.
 * - Nothing here ever modifies a file, the index or any ref. Git is run with
 *   external diff, textconv, filters, fsmonitor, pagers and transports
 *   disabled (see packages/git).
 * - Every result says how fresh it is (`checkedAt`) and which version of the
 *   file it describes (`fingerprint`), so the renderer never shows an old diff
 *   as if it were current.
 */

const UuidSchema = z.uuid();

/** Opaque scan id (uuid) assigned by Main to one listing. */
export const ChangesScanIdSchema = z.uuid();
/** `e<index>`: position of the entry in its scan. Valid for that scan only. */
export const ChangeEntryIdSchema = z.string().regex(/^e\d{1,5}$/);

export const ChangesListRequestSchema = z
  .object({
    projectId: UuidSchema,
    /** Bypass Main's short-lived cache (explicit Refresh). */
    force: z.boolean().optional(),
  })
  .strict();
export type ChangesListRequest = z.infer<typeof ChangesListRequestSchema>;

export const ChangesDiffRequestSchema = z
  .object({
    projectId: UuidSchema,
    scanId: ChangesScanIdSchema,
    entryId: ChangeEntryIdSchema,
  })
  .strict();
export type ChangesDiffRequest = z.infer<typeof ChangesDiffRequestSchema>;

export const ChangesRevealRequestSchema = ChangesDiffRequestSchema;
export type ChangesRevealRequest = ChangesDiffRequest;

/**
 * Where a change lives. A tracked file changed both in the index and in the
 * worktree yields TWO entries (one `staged`, one `unstaged`), each with its own
 * kind, line counts, base and diff.
 */
export type ChangeArea = 'conflicted' | 'staged' | 'unstaged' | 'untracked';
export const CHANGE_AREAS: readonly ChangeArea[] = ['conflicted', 'staged', 'unstaged', 'untracked'];

/** staged: from the X code (index vs HEAD); unstaged: from the Y code (worktree vs index). */
export type ChangeKind =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'type-changed'
  | 'untracked'
  | 'unmerged';

/** Porcelain v2 unmerged XY: UU AA DD AU UA DU UD. */
export type ConflictType =
  | 'both-modified'
  | 'both-added'
  | 'both-deleted'
  | 'added-by-us'
  | 'added-by-them'
  | 'deleted-by-us'
  | 'deleted-by-them';

export interface ChangeEntry {
  /** `e<n>`; only meaningful together with the listing's scanId. */
  id: string;
  area: ChangeArea;
  kind: ChangeKind;
  /** Relative to the repository root, exactly as reported by Git. Display only. */
  path: string;
  /** Source of a rename / copy, else null. */
  originalPath: string | null;
  conflict: ConflictType | null;
  /** null = binary, unknown, or beyond the untracked line-count budget. */
  lines: { added: number; deleted: number } | null;
  /** null = unknown. */
  binary: boolean | null;
  /**
   * Opaque version marker of what this entry shows (index object id for
   * staged; index id + worktree size/mtime for unstaged; size/mtime for
   * untracked). Equal fingerprints across scans => the diff is unchanged.
   */
  fingerprint: string;
}

export interface ChangesRepository {
  state: 'repository';
  projectId: string;
  scanId: string;
  /** Repository top level. */
  root: string;
  branch: string | null;
  /** Abbreviated HEAD oid, null before the first commit. */
  headOid: string | null;
  detached: boolean;
  initial: boolean;
  /** Ordered: conflicted, staged, unstaged, untracked; then by path. At most MAX_CHANGES_ENTRIES. */
  entries: ChangeEntry[];
  /** Always complete, even when `truncated`. */
  counts: Record<ChangeArea, number>;
  /** Sum of the known line counts (see lineCounts). */
  totals: { added: number; deleted: number };
  /** complete: every non-binary entry has lines; partial: some unknown; unavailable: numstat failed. */
  lineCounts: 'complete' | 'partial' | 'unavailable';
  truncated: boolean;
  /** Epoch ms when Git was run. */
  checkedAt: number;
}

/**
 * - not-repository: the project folder is not inside a Git work tree (V1: Git only).
 * - missing: the project folder no longer exists.
 * - unavailable: git is not installed / runnable (reason is user-safe).
 * - error: git failed, timed out or refused an unsafe configuration (reason is user-safe, never git output).
 */
export type ChangesListing =
  | ChangesRepository
  | { state: 'not-repository'; projectId: string; checkedAt: number }
  | { state: 'missing'; projectId: string; checkedAt: number }
  | { state: 'unavailable'; projectId: string; reason: string; checkedAt: number }
  | { state: 'error'; projectId: string; reason: string; checkedAt: number };

/** What the diff compares. */
export type DiffBase =
  | { kind: 'index-vs-head'; headOid: string | null }
  | { kind: 'worktree-vs-index' }
  | { kind: 'untracked' };

export type DiffLine =
  | { t: ' ' | '+' | '-'; old: number | null; new: number | null; text: string; cut?: true }
  /** "\ No newline at end of file". */
  | { t: '\\'; text: string };

export interface DiffHunk {
  /** The `@@ … @@` line, including its function context. */
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

interface DiffIdentity {
  scanId: string;
  entryId: string;
  /** Fingerprint of the entry this diff was computed for. */
  fingerprint: string;
  checkedAt: number;
}

export type FileDiff =
  | (DiffIdentity & {
      kind: 'text';
      base: DiffBase;
      hunks: DiffHunk[];
      /** Permission change (e.g. 100644 -> 100755), else null. */
      modeChange: { from: string; to: string } | null;
      /** Symbolic link (its target is the content). */
      symlink: boolean;
      /** More than MAX_DIFF_LINES lines: the rest is not returned. */
      truncated: boolean;
      /** lossy: invalid UTF-8 was replaced. */
      encoding: 'utf8' | 'lossy';
    })
  | (DiffIdentity & { kind: 'binary'; base: DiffBase })
  | (DiffIdentity & { kind: 'too-large'; base: DiffBase; bytes: number | null })
  | (DiffIdentity & { kind: 'conflict'; conflict: ConflictType })
  /** The scan or entry is no longer known, or the file changed since the scan: list again. */
  | { kind: 'stale'; scanId: string; entryId: string }
  /** Superseded by a newer diff request from the same window. */
  | { kind: 'cancelled'; scanId: string; entryId: string }
  | (DiffIdentity & { kind: 'error'; reason: string });
