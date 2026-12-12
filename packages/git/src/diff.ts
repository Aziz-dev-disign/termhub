import { lstat } from 'node:fs/promises';
import type { DiffBase } from '@termhub/shared';
import { MAX_DIFF_BYTES, MAX_DIFF_FILE_BYTES, MAX_UNTRACKED_READ_BYTES } from '@termhub/shared/constants';
import type { FileDiffResult, ReadFileDiffOptions, ScannedEntry } from './changes-contract';
import { createGitRun, fingerprintStamp, readSafeContext, REASON_UNSAFE_CHANGES_CONFIG } from './changes';
import { buildAddedFileDiff, parseUnifiedPatch, PatchParseError, type PatchLimits } from './patch';
import { patchCommand } from './safe-args';
import { describeFailure, GitSpawnError } from './status';
import { readUntrackedFile, statStamp } from './untracked';
import { containedPath } from './worktree-path';

export const REASON_UNEXPECTED_DIFF = 'Unexpected output from git diff.';
export const REASON_OUTSIDE = 'This file is outside the repository.';
export const REASON_NOT_REGULAR = 'This entry is not a regular file.';
export const REASON_UNREADABLE = 'TermHub cannot read this file.';

export interface ReadFileDiffInternalOptions extends ReadFileDiffOptions {
  /** TESTS ONLY: runs between lstat and open of an untracked file. */
  afterLstat?: () => Promise<void>;
  /** TESTS ONLY: output caps. */
  limits?: PatchLimits;
}

function baseOf(entry: ScannedEntry, headOid: string | null): DiffBase {
  if (entry.area === 'staged') return { kind: 'index-vs-head', headOid };
  if (entry.area === 'unstaged') return { kind: 'worktree-vs-index' };
  return { kind: 'untracked' };
}

async function currentStamp(root: string, relativePath: string): Promise<{ stamp: string; size: number | null }> {
  const absolute = containedPath(root, relativePath);
  if (absolute === null) return { stamp: 'missing', size: null };
  try {
    const info = await lstat(absolute);
    return { stamp: statStamp(info), size: info.isFile() ? info.size : null };
  } catch {
    return { stamp: 'missing', size: null };
  }
}

async function untrackedDiff(entry: ScannedEntry, options: ReadFileDiffInternalOptions): Promise<FileDiffResult> {
  const { fingerprint } = entry;
  const base: DiffBase = { kind: 'untracked' };
  const read = await readUntrackedFile(options.root, entry.path, {
    maxBytes: MAX_UNTRACKED_READ_BYTES,
    maxFileBytes: MAX_DIFF_FILE_BYTES,
    afterLstat: options.afterLstat,
  });
  if (options.signal?.aborted) return { kind: 'cancelled' };
  switch (read.kind) {
    case 'outside':
      return { kind: 'error', reason: REASON_OUTSIDE, fingerprint };
    case 'missing':
    case 'stale':
      return { kind: 'stale' };
    case 'not-regular':
      return { kind: 'error', reason: REASON_NOT_REGULAR, fingerprint };
    case 'unreadable':
      return { kind: 'error', reason: REASON_UNREADABLE, fingerprint };
    default:
      break;
  }
  // The file changed since the scan: the listing must be read again.
  if (fingerprintStamp(fingerprint) !== read.stamp) return { kind: 'stale' };
  if (read.kind === 'too-large') return { kind: 'too-large', base, bytes: read.bytes, fingerprint };
  if (read.kind === 'symlink') {
    // Like git: the target is the content, without a final newline.
    const { hunks, truncated, encoding } = buildAddedFileDiff(read.target, false, options.limits);
    return { kind: 'text', base, hunks, modeChange: null, symlink: true, truncated, encoding, fingerprint };
  }
  if (read.binary) return { kind: 'binary', base, fingerprint };
  const { hunks, truncated, encoding } = buildAddedFileDiff(read.data, read.partial, options.limits);
  return { kind: 'text', base, hunks, modeChange: null, symlink: false, truncated, encoding, fingerprint };
}

/** READ-ONLY diff of one scanned entry (see ReadFileDiff in changes-contract.ts). */
export async function readFileDiff(entry: ScannedEntry, options: ReadFileDiffInternalOptions): Promise<FileDiffResult> {
  const { fingerprint } = entry;
  if (entry.area === 'conflicted') {
    return { kind: 'conflict', conflict: entry.conflict ?? 'both-modified', fingerprint };
  }
  if (options.signal?.aborted) return { kind: 'cancelled' };
  if (entry.area === 'untracked') return untrackedDiff(entry, options);

  const base = baseOf(entry, options.headOid);
  const cached = entry.area === 'staged';

  if (!cached) {
    // Worktree side: the file must still be the scanned version, and small enough to diff.
    const current = await currentStamp(options.root, entry.path);
    if (fingerprintStamp(fingerprint) !== current.stamp) return { kind: 'stale' };
    if (current.size !== null && current.size > MAX_DIFF_FILE_BYTES) {
      return { kind: 'too-large', base, bytes: current.size, fingerprint };
    }
  }

  const run = createGitRun(options);
  const failure = (result: Exclude<Awaited<ReturnType<typeof run>>, { ok: true }>): FileDiffResult => {
    if (result.reason === 'spawn-failed') throw new GitSpawnError();
    if (result.reason === 'aborted') return { kind: 'cancelled' };
    if (result.reason === 'max-buffer') return { kind: 'too-large', base, bytes: null, fingerprint };
    return { kind: 'error', reason: describeFailure(result, run.timeoutMs), fingerprint };
  };

  const safe = await readSafeContext(run, options.root);
  if (!safe.ok) {
    if ('failure' in safe) return failure(safe.failure);
    return { kind: 'error', reason: REASON_UNSAFE_CHANGES_CONFIG, fingerprint };
  }

  const paths = entry.originalPath !== null ? [entry.originalPath, entry.path] : [entry.path];
  const result = await run(safe.context, patchCommand(cached, entry.kind === 'copied'), paths, {
    maxBuffer: MAX_DIFF_BYTES,
    keepBytes: true,
  });
  if (!result.ok) return failure(result);
  try {
    const patch = parseUnifiedPatch(result.bytes ?? result.stdout, {
      ...options.limits,
      sections: entry.kind === 'copied' ? 'copy-destination' : 'all',
    });
    if (patch.binary) return { kind: 'binary', base, fingerprint };
    return {
      kind: 'text',
      base,
      hunks: patch.hunks,
      modeChange: patch.modeChange,
      symlink: patch.symlink,
      truncated: patch.truncated,
      encoding: patch.encoding,
      fingerprint,
    };
  } catch (error) {
    if (error instanceof PatchParseError) return { kind: 'error', reason: REASON_UNEXPECTED_DIFF, fingerprint };
    throw error;
  }
}
