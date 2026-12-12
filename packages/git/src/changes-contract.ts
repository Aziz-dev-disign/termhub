/**
 * Agent Intelligence phase 1 — internal contract between packages/git (Git
 * Engine) and Main (ChangesService). Frozen by the Tech Lead before the
 * parallel work; implementations live in changes.ts / diff.ts / untracked.ts /
 * worktree-path.ts.
 *
 * Pure Node (no Electron). Never logs, never writes to disk, never modifies a
 * file, the index or a ref.
 */
import type { ChangeEntry, ChangesRepository, DiffBase, FileDiff } from '@termhub/shared';

/** A scanned entry before Main assigns its `e<n>` id. */
export type ScannedEntry = Omit<ChangeEntry, 'id'>;

export interface ReadChangesOptions {
  /** Located git executable (see locateGit). */
  executable: string;
  /** Full environment (see buildGitEnv). */
  env: Readonly<Record<string, string>>;
  /** Per git invocation (default GIT_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Aborts every running git process of this read (process group killed). */
  signal?: AbortSignal;
  /** Default MAX_CHANGES_ENTRIES. */
  maxEntries?: number;
  /** Default UNTRACKED_LINECOUNT_BUDGET. */
  untrackedLineBudget?: { files: number; bytes: number };
  now?: () => number;
}

/**
 * Result of readChanges. Mirrors ChangesListing without the Main-owned fields
 * (projectId, scanId, entry ids).
 */
export type ChangesScan =
  | (Omit<ChangesRepository, 'projectId' | 'scanId' | 'entries'> & { entries: ScannedEntry[] })
  | { state: 'not-repository'; checkedAt: number }
  | { state: 'missing'; checkedAt: number }
  | { state: 'error'; reason: string; checkedAt: number }
  | { state: 'cancelled'; checkedAt: number };

/**
 * READ-ONLY listing of `directory`'s repository:
 *   rev-parse --show-toplevel; config --get-regexp ^filter\. / ^diff\. ;
 *   status --porcelain=v2 --branch -z --untracked-files=all --ignore-submodules=all ;
 *   diff [--cached] --numstat -z -M --no-ext-diff --no-textconv --no-color --ignore-submodules=all
 * every call prefixed by the safe arguments (gitBaseArgs, --literal-pathspecs,
 * filter + diff driver neutralization). Untracked line counts are computed by
 * bounded reads within the budget. Never throws for git failures (states);
 * throws GitSpawnError when the executable cannot be started.
 */
export type ReadChanges = (directory: string, options: ReadChangesOptions) => Promise<ChangesScan>;

export interface ReadFileDiffOptions extends ReadChangesOptions {
  /** Repository root of the scan (absolute). */
  root: string;
  /** Abbreviated HEAD oid of the scan (for the index-vs-head base). */
  headOid: string | null;
}

/** FileDiff without the Main-owned identity (scanId, entryId, checkedAt are added by Main). */
type WithoutIdentity<T> = T extends unknown ? Omit<T, 'scanId' | 'entryId' | 'checkedAt'> : never;
export type FileDiffResult = WithoutIdentity<Exclude<FileDiff, { kind: 'stale' } | { kind: 'cancelled' }>>
  | { kind: 'stale' }
  | { kind: 'cancelled' };

/**
 * READ-ONLY diff of one scanned entry:
 * - staged:     diff --cached ... -- <path>   (rename/copy: -- <originalPath> <path>)
 * - unstaged:   diff ... -- <path>            (worktree file larger than MAX_DIFF_FILE_BYTES -> too-large, git not run)
 * - untracked:  no git; bounded read (lstat, O_NOFOLLOW, same-inode check, containment) -> one '+' hunk;
 *               a symlink is never followed (its target is shown); a file replaced during the read -> stale
 * - conflicted: { kind: 'conflict' } (no diff in V1)
 * `fingerprint` is the entry's fingerprint (from the scan). `base` as DiffBase.
 * Never throws for git / fs failures; throws GitSpawnError when git cannot be started.
 */
export type ReadFileDiff = (entry: ScannedEntry, options: ReadFileDiffOptions) => Promise<FileDiffResult>;

export type RevealPathResult =
  | { ok: true; absolutePath: string }
  | { ok: false; reason: 'outside-repository' | 'not-on-disk' };

/**
 * Resolves `relativePath` under `root` for "Reveal in Finder": rejects `..`,
 * absolute paths, NUL, a parent directory whose realpath leaves the root, and
 * a path that does not exist (lstat: a symlink itself is revealed, never
 * followed). Read-only.
 */
export type ResolveRevealPath = (root: string, relativePath: string) => Promise<RevealPathResult>;

export type { DiffBase };

/**
 * What Main's ChangesService uses. `createGitClient` returns a GitClient that
 * also implements this (git located once, sanitized environment), so Main
 * needs no second client.
 */
export interface GitChangesClient {
  /** `unavailable`: git not installed / not runnable (user-safe reason). */
  changes(
    directory: string,
    options?: { signal?: AbortSignal; force?: boolean },
  ): Promise<ChangesScan | { state: 'unavailable'; reason: string; checkedAt: number }>;
  fileDiff(
    entry: ScannedEntry,
    options: { root: string; headOid: string | null; signal?: AbortSignal },
  ): Promise<FileDiffResult | { kind: 'error'; reason: string; base: DiffBase | null }>;
  resolveRevealPath: ResolveRevealPath;
}
