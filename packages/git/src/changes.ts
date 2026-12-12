import { lstat, realpath } from 'node:fs/promises';
import type { ChangeArea, ChangeKind, ConflictType } from '@termhub/shared';
import { MAX_CHANGES_ENTRIES, MAX_UNTRACKED_READ_BYTES, UNTRACKED_LINECOUNT_BUDGET } from '@termhub/shared/constants';
import type { ChangesScan, ReadChangesOptions, ScannedEntry } from './changes-contract';
import { parseConfigSubsections } from './filters';
import { numstatByPath, NumstatParseError, parseNumstatZ, type LineStat } from './numstat';
import { abbreviateOid, parsePorcelainEntries, PorcelainParseError, type PorcelainEntry } from './porcelain';
import { GIT_MAX_STDOUT, GIT_TIMEOUT_MS, runCommand, type RunResult } from './runner';
import {
  configRegexpCommand,
  numstatCommand,
  preflightContext,
  safeDiffArgs,
  SHOW_TOPLEVEL_COMMAND,
  STATUS_COMMAND,
  type SafeGitContext,
} from './safe-args';
import { describeFailure, directoryState, GitSpawnError, isNotRepository } from './status';
import { countLines, readUntrackedFile, statStamp } from './untracked';
import { containedPath } from './worktree-path';

/** Fixed reason when configured filters / diff drivers cannot be safely disabled (nothing else is run). */
export const REASON_UNSAFE_CHANGES_CONFIG =
  'This repository configures Git filters or diff drivers that TermHub cannot safely disable; the changes are not read.';
export const REASON_UNEXPECTED_STATUS = 'Unexpected output from git status.';
export const REASON_DENIED = 'TermHub does not have permission to read this folder.';

type Failure = Exclude<RunResult, { ok: true }>;

export interface GitRun {
  (context: SafeGitContext, command: readonly string[], paths?: readonly string[], extra?: { maxBuffer?: number; keepBytes?: boolean }): Promise<RunResult>;
  timeoutMs: number;
}

/** Every git invocation of the Changes Explorer goes through safeDiffArgs. */
export function createGitRun(options: Pick<ReadChangesOptions, 'executable' | 'env' | 'timeoutMs' | 'signal'>): GitRun {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  const run = ((context, command, paths = [], extra = {}) =>
    runCommand(options.executable, safeDiffArgs(context, command, paths), {
      env: options.env,
      timeoutMs,
      maxBuffer: extra.maxBuffer ?? GIT_MAX_STDOUT,
      keepBytes: extra.keepBytes,
      signal: options.signal,
    })) as GitRun;
  run.timeoutMs = timeoutMs;
  return run;
}

const CONFIG_MAX_BUFFER = 1024 * 1024;

export type SafeContextResult =
  | { ok: true; context: SafeGitContext }
  | { ok: false; failure: Failure }
  | { ok: false; unsafe: true };

type SubsectionsResult = { ok: true; names: string[] } | Exclude<SafeContextResult, { ok: true }>;

async function readSubsections(run: GitRun, root: string, section: 'filter' | 'diff'): Promise<SubsectionsResult> {
  const result = await run(preflightContext(root), configRegexpCommand(section), [], { maxBuffer: CONFIG_MAX_BUFFER });
  if (!result.ok) {
    if (result.reason === 'exit-code' && result.code === 1 && result.stderr.length === 0) return { ok: true, names: [] };
    return { ok: false, failure: result };
  }
  const parsed = parseConfigSubsections(result.stdout, section);
  return parsed.ok ? { ok: true, names: parsed.names } : { ok: false, unsafe: true };
}

/**
 * Reads the configured filter and diff driver names (reading config executes
 * nothing) and returns the context every later call in `root` must use. A
 * git failure wins over an unsafe configuration (it is reported as is).
 */
export async function readSafeContext(run: GitRun, root: string): Promise<SafeContextResult> {
  const [filters, diffDrivers] = await Promise.all([
    readSubsections(run, root, 'filter'),
    readSubsections(run, root, 'diff'),
  ]);
  if (!filters.ok && 'failure' in filters) return filters;
  if (!diffDrivers.ok && 'failure' in diffDrivers) return diffDrivers;
  if (!filters.ok || !diffDrivers.ok) return { ok: false, unsafe: true };
  return { ok: true, context: { root, filters: filters.names, diffDrivers: diffDrivers.names } };
}

const CODE_KIND: Readonly<Record<string, ChangeKind>> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'type-changed',
};

const CONFLICTS: Readonly<Record<string, ConflictType>> = {
  UU: 'both-modified',
  AA: 'both-added',
  DD: 'both-deleted',
  AU: 'added-by-us',
  UA: 'added-by-them',
  DU: 'deleted-by-us',
  UD: 'deleted-by-them',
};

function kindOfCode(code: string): ChangeKind {
  const kind = CODE_KIND[code];
  if (!kind) throw new PorcelainParseError('Unexpected change code');
  return kind;
}

const AREA_ORDER: Readonly<Record<ChangeArea, number>> = { conflicted: 0, staged: 1, unstaged: 2, untracked: 3 };

/** Code-unit order (stable, locale independent). */
function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Worktree version marker of a tracked path: size + mtime, or `missing`. */
async function worktreeStamp(root: string, relativePath: string): Promise<string> {
  const absolute = containedPath(root, relativePath);
  if (absolute === null) return 'missing';
  try {
    return statStamp(await lstat(absolute));
  } catch {
    return 'missing';
  }
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Splits porcelain entries into scanned entries (lines filled later). */
export function entriesFromPorcelain(entries: readonly PorcelainEntry[]): Array<{ entry: ScannedEntry; source: PorcelainEntry }> {
  const out: Array<{ entry: ScannedEntry; source: PorcelainEntry }> = [];
  const base = { lines: null, binary: null, fingerprint: '' } as const;
  for (const source of entries) {
    if (source.type === 'untracked') {
      out.push({ source, entry: { ...base, area: 'untracked', kind: 'untracked', path: source.path, originalPath: null, conflict: null } });
    } else if (source.type === 'unmerged') {
      const conflict = CONFLICTS[source.x + source.y];
      if (!conflict) throw new PorcelainParseError('Unexpected conflict code');
      out.push({
        source,
        entry: {
          ...base,
          area: 'conflicted',
          kind: 'unmerged',
          path: source.path,
          originalPath: null,
          conflict,
          fingerprint: `c:${source.x}${source.y}:${source.h1}:${source.h2}:${source.h3}`,
        },
      });
    } else {
      const original = source.type === 'rename' ? source.originalPath : null;
      if (source.x !== '.') {
        out.push({
          source,
          entry: {
            ...base,
            area: 'staged',
            kind: kindOfCode(source.x),
            path: source.path,
            originalPath: source.x === 'R' || source.x === 'C' ? original : null,
            conflict: null,
            fingerprint: `s:${source.hH}:${source.mH}:${source.hI}:${source.mI}`,
          },
        });
      }
      if (source.y !== '.') {
        out.push({
          source,
          entry: {
            ...base,
            area: 'unstaged',
            kind: kindOfCode(source.y),
            path: source.path,
            originalPath: source.y === 'R' || source.y === 'C' ? original : null,
            conflict: null,
            // the worktree stamp is appended by readChanges
            fingerprint: `u:${source.hI}:${source.mI}:${source.mW}`,
          },
        });
      }
    }
  }
  return out;
}

type NumstatOutcome = { ok: true; byPath: Map<string, LineStat> } | { ok: false; aborted: boolean };

async function readNumstat(run: GitRun, context: SafeGitContext, cached: boolean, entries: readonly ScannedEntry[]): Promise<NumstatOutcome> {
  const area = cached ? 'staged' : 'unstaged';
  const inArea = entries.filter((e) => e.area === area);
  if (inArea.length === 0) return { ok: true, byPath: new Map() };
  const result = await run(context, numstatCommand(cached, inArea.some((e) => e.kind === 'copied')));
  if (!result.ok) {
    if (result.reason === 'spawn-failed') throw new GitSpawnError();
    return { ok: false, aborted: result.reason === 'aborted' };
  }
  try {
    return { ok: true, byPath: numstatByPath(parseNumstatZ(result.stdout)) };
  } catch (error) {
    if (error instanceof NumstatParseError) return { ok: false, aborted: false };
    throw error;
  }
}

/** Fingerprint suffix separator: the worktree stamp is always the last `|` field. */
export const STAMP_SEPARATOR = '|';

/** The worktree stamp recorded in an unstaged / untracked fingerprint (null for other areas). */
export function fingerprintStamp(fingerprint: string): string | null {
  const index = fingerprint.lastIndexOf(STAMP_SEPARATOR);
  return index < 0 ? null : fingerprint.slice(index + 1);
}

/**
 * READ-ONLY listing of `directory`'s repository (see ReadChanges in
 * changes-contract.ts).
 */
export async function readChanges(directory: string, options: ReadChangesOptions): Promise<ChangesScan> {
  const now = options.now ?? Date.now;
  const signal = options.signal;
  const maxEntries = options.maxEntries ?? MAX_CHANGES_ENTRIES;
  const budget = { ...(options.untrackedLineBudget ?? UNTRACKED_LINECOUNT_BUDGET) };
  const run = createGitRun(options);
  const cancelled = (): ChangesScan => ({ state: 'cancelled', checkedAt: now() });
  const fail = (result: Failure): ChangesScan => {
    if (result.reason === 'spawn-failed') throw new GitSpawnError();
    if (result.reason === 'aborted') return cancelled();
    return { state: 'error', reason: describeFailure(result, run.timeoutMs), checkedAt: now() };
  };

  if (signal?.aborted) return cancelled();
  const dirState = await directoryState(directory);
  if (dirState === 'missing') return { state: 'missing', checkedAt: now() };
  if (dirState === 'denied') return { state: 'error', reason: REASON_DENIED, checkedAt: now() };

  const top = await run(preflightContext(directory), SHOW_TOPLEVEL_COMMAND, [], { maxBuffer: 64 * 1024 });
  if (!top.ok) {
    if (isNotRepository(top)) return { state: 'not-repository', checkedAt: now() };
    return fail(top);
  }
  const root = top.stdout.endsWith('\n') ? top.stdout.slice(0, -1) : top.stdout;
  if (root.length === 0) return { state: 'not-repository', checkedAt: now() };

  const safe = await readSafeContext(run, root);
  if (!safe.ok) {
    if ('failure' in safe) return fail(safe.failure);
    return { state: 'error', reason: REASON_UNSAFE_CHANGES_CONFIG, checkedAt: now() };
  }
  const { context } = safe;

  const status = await run(context, STATUS_COMMAND);
  const checkedAt = now();
  if (!status.ok) return fail(status);

  let parsed: ReturnType<typeof parsePorcelainEntries>;
  let scanned: Array<{ entry: ScannedEntry; source: PorcelainEntry }>;
  try {
    parsed = parsePorcelainEntries(status.stdout);
    scanned = entriesFromPorcelain(parsed.entries);
  } catch (error) {
    if (error instanceof PorcelainParseError) return { state: 'error', reason: REASON_UNEXPECTED_STATUS, checkedAt };
    throw error;
  }

  const entries = scanned.map((item) => item.entry);
  const unstaged = entries.filter((e) => e.area === 'unstaged');

  const [stagedStats, unstagedStats, stamps] = await Promise.all([
    readNumstat(run, context, true, entries),
    readNumstat(run, context, false, entries),
    mapLimit(unstaged, 16, (e) => worktreeStamp(root, e.path)),
  ]);
  if (signal?.aborted || (!stagedStats.ok && stagedStats.aborted) || (!unstagedStats.ok && unstagedStats.aborted)) {
    return cancelled();
  }
  unstaged.forEach((e, index) => {
    e.fingerprint = `${e.fingerprint}${STAMP_SEPARATOR}${stamps[index] ?? 'missing'}`;
  });

  for (const e of entries) {
    const stats = e.area === 'staged' ? stagedStats : e.area === 'unstaged' ? unstagedStats : null;
    if (!stats || !stats.ok) continue;
    const stat = stats.byPath.get(e.path);
    if (!stat) continue;
    e.binary = stat.binary;
    e.lines = stat.binary || stat.added === null || stat.deleted === null ? null : { added: stat.added, deleted: stat.deleted };
  }

  entries.sort((a, b) => AREA_ORDER[a.area] - AREA_ORDER[b.area] || comparePaths(a.path, b.path));

  // Untracked: stamp every entry, count lines within the budget (bounded safe reads, no git).
  let realRoot: string | undefined;
  try {
    realRoot = await realpath(root);
  } catch {
    realRoot = undefined;
  }
  for (const e of entries) {
    if (e.area !== 'untracked') continue;
    if (signal?.aborted) return cancelled();
    const canCount = realRoot !== undefined && budget.files > 0 && budget.bytes > 0;
    if (!canCount) {
      e.fingerprint = `n${STAMP_SEPARATOR}${await worktreeStamp(root, e.path)}`;
      continue;
    }
    const cap = Math.min(MAX_UNTRACKED_READ_BYTES, budget.bytes);
    const read = await readUntrackedFile(root, e.path, { maxBytes: cap, maxFileBytes: cap, realRoot });
    budget.files -= 1;
    if (read.kind === 'file') {
      budget.bytes -= read.data.length;
      e.binary = read.binary;
      e.lines = read.binary || read.partial ? null : { added: countLines(read.data), deleted: 0 };
      e.fingerprint = `n${STAMP_SEPARATOR}${read.stamp}`;
    } else if (read.kind === 'symlink') {
      e.binary = false;
      e.lines = { added: 1, deleted: 0 };
      e.fingerprint = `n${STAMP_SEPARATOR}${read.stamp}`;
    } else if (read.kind === 'too-large') {
      e.fingerprint = `n${STAMP_SEPARATOR}${read.stamp}`;
    } else {
      e.fingerprint = `n${STAMP_SEPARATOR}${await worktreeStamp(root, e.path)}`;
    }
  }
  if (signal?.aborted) return cancelled();

  const counts: Record<ChangeArea, number> = { conflicted: 0, staged: 0, unstaged: 0, untracked: 0 };
  const totals = { added: 0, deleted: 0 };
  let unknown = false;
  for (const e of entries) {
    counts[e.area] += 1;
    if (e.lines) {
      totals.added += e.lines.added;
      totals.deleted += e.lines.deleted;
    } else if (e.area !== 'conflicted' && e.binary !== true) {
      unknown = true;
    }
  }
  const lineCounts =
    !stagedStats.ok && !unstagedStats.ok ? 'unavailable' : unknown || !stagedStats.ok || !unstagedStats.ok ? 'partial' : 'complete';

  return {
    state: 'repository',
    root,
    branch: parsed.branch,
    headOid: abbreviateOid(parsed.oid),
    detached: parsed.detached,
    initial: parsed.initial,
    entries: entries.slice(0, Math.max(0, maxEntries)),
    counts,
    totals,
    lineCounts,
    truncated: entries.length > maxEntries,
    checkedAt,
  };
}
