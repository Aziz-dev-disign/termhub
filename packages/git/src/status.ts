import { stat } from 'node:fs/promises';
import type { GitStatus } from '@termhub/shared';
import { MAX_GIT_FILES } from '@termhub/shared/constants';
import { gitBaseArgs } from './environment';
import { filterNeutralizationArgs, parseFilterDrivers } from './filters';
import { abbreviateOid, parsePorcelainV2, PorcelainParseError } from './porcelain';
import { GIT_MAX_STDOUT, GIT_TIMEOUT_MS, runCommand, type RunResult } from './runner';

export interface ReadGitStatusOptions {
  /** Located git executable (see locateGit). */
  executable: string;
  /** Full environment (see buildGitEnv). */
  env: Readonly<Record<string, string>>;
  timeoutMs?: number;
  maxBuffer?: number;
  maxFiles?: number;
  now?: () => number;
}

/** Raised when the executable could not be started at all (removed since it was located). */
export class GitSpawnError extends Error {
  override readonly name = 'GitSpawnError';
  constructor() {
    super('Git could not be started.');
  }
}

/**
 * User-safe reason of a failed git call: never contains git's output (it may
 * carry paths or branch names).
 */
export function describeFailure(result: Exclude<RunResult, { ok: true }>, timeoutMs: number): string {
  switch (result.reason) {
    case 'timeout':
      return `Git did not answer within ${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`}.`;
    case 'max-buffer':
      return 'Too many changes for TermHub to read the status.';
    case 'spawn-failed':
      return 'Git could not be started.';
    case 'aborted':
      return 'The Git read was cancelled.';
    case 'exit-code':
      if (/dubious ownership/i.test(result.stderr)) {
        return 'Git refuses this repository because it is owned by another user (see "git config safe.directory").';
      }
      return `Git failed (exit code ${result.code === null ? 'unknown' : String(result.code)}).`;
  }
}

export function isNotRepository(result: Exclude<RunResult, { ok: true }>): boolean {
  return (
    result.reason === 'exit-code' &&
    /not a git repository|must be run in a work tree/i.test(result.stderr)
  );
}

export type DirectoryState = 'directory' | 'missing' | 'denied';

export async function directoryState(directory: string): Promise<DirectoryState> {
  try {
    return (await stat(directory)).isDirectory() ? 'directory' : 'missing';
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'EACCES' || code === 'EPERM' ? 'denied' : 'missing';
  }
}

/**
 * READ-ONLY Git status of `directory`. Every invocation goes through
 * `gitBaseArgs` (--no-optional-locks, core.fsmonitor=false, -C) and is
 * bounded. Commands (all read-only, local refs only, no network):
 *   rev-parse --show-toplevel
 *   config -z --get-regexp ^filter\.                              (in the root)
 *   [-c filter.<name>.clean= ... per configured driver, see filters.ts]
 *     status --porcelain=v2 --branch -z --untracked-files=normal --ignore-submodules=all
 *   symbolic-ref --quiet --short refs/remotes/origin/HEAD
 *   rev-parse --verify --quiet refs/heads/main | refs/heads/master   (fallback)
 * Never throws for git failures (returns the `error` state); throws
 * GitSpawnError when the executable cannot be started.
 */
export async function readGitStatus(directory: string, options: ReadGitStatusOptions): Promise<GitStatus> {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  const run = (cwd: string, args: string[], maxBuffer = 64 * 1024): Promise<RunResult> =>
    runCommand(options.executable, [...gitBaseArgs(cwd), ...args], { env: options.env, timeoutMs, maxBuffer });
  const fail = (result: Exclude<RunResult, { ok: true }>): GitStatus => {
    if (result.reason === 'spawn-failed') throw new GitSpawnError();
    return { state: 'error', directory, reason: describeFailure(result, timeoutMs), checkedAt: now() };
  };

  const dirState = await directoryState(directory);
  if (dirState === 'missing') return { state: 'missing', directory, checkedAt: now() };
  if (dirState === 'denied') {
    return { state: 'error', directory, reason: 'TermHub does not have permission to read this folder.', checkedAt: now() };
  }

  const top = await run(directory, ['rev-parse', '--show-toplevel']);
  if (!top.ok) {
    if (isNotRepository(top)) return { state: 'not-repository', directory, checkedAt: now() };
    return fail(top);
  }
  const root = top.stdout.endsWith('\n') ? top.stdout.slice(0, -1) : top.stdout;
  if (root.length === 0) return { state: 'not-repository', directory, checkedAt: now() };

  const [filters, mainBranch] = await Promise.all([readFilterDrivers(root, run), detectMainBranch(root, run)]);
  if (!filters.ok) {
    if ('result' in filters) return fail(filters.result);
    return { state: 'error', directory, reason: REASON_UNSAFE_FILTERS, checkedAt: now() };
  }
  const status = await run(
    root,
    [
      ...filterNeutralizationArgs(filters.names),
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--untracked-files=normal',
      '--ignore-submodules=all',
    ],
    options.maxBuffer ?? GIT_MAX_STDOUT,
  );
  const checkedAt = now();
  if (!status.ok) return fail(status);

  try {
    const parsed = parsePorcelainV2(status.stdout, options.maxFiles ?? MAX_GIT_FILES);
    const { counts } = parsed;
    return {
      state: 'repository',
      directory,
      root,
      branch: parsed.branch,
      headOid: abbreviateOid(parsed.oid),
      detached: parsed.detached,
      initial: parsed.initial,
      mainBranch,
      sync: parsed.sync,
      clean: counts.changed === 0 && counts.untracked === 0,
      counts,
      files: parsed.files,
      filesTruncated: parsed.filesTruncated,
      checkedAt,
    };
  } catch (error) {
    if (error instanceof PorcelainParseError) {
      return { state: 'error', directory, reason: 'Unexpected output from git status.', checkedAt };
    }
    throw error;
  }
}

/** Fixed reason when the configured filter drivers cannot be safely disabled (never runs `status`). */
export const REASON_UNSAFE_FILTERS =
  'This repository configures Git content filters that TermHub cannot safely disable; the status is not read.';

type FilterDrivers =
  | { ok: true; names: string[] }
  | { ok: false; result: Exclude<RunResult, { ok: true }> }
  | { ok: false; unsafe: true };

/**
 * Every configured `filter.<name>.*` key, all scopes and includes (reading
 * config executes nothing). Exit code 1 with no output means "no match".
 */
async function readFilterDrivers(
  root: string,
  run: (cwd: string, args: string[], maxBuffer?: number) => Promise<RunResult>,
): Promise<FilterDrivers> {
  const result = await run(root, ['config', '-z', '--get-regexp', '^filter\\.']);
  if (!result.ok) {
    if (result.reason === 'exit-code' && result.code === 1 && result.stderr.length === 0) return { ok: true, names: [] };
    return { ok: false, result };
  }
  const parsed = parseFilterDrivers(result.stdout);
  return parsed.ok ? { ok: true, names: parsed.names } : { ok: false, unsafe: true };
}

/** origin/HEAD target (without "origin/"), else local main, else local master, else null. */
async function detectMainBranch(
  root: string,
  run: (cwd: string, args: string[]) => Promise<RunResult>,
): Promise<string | null> {
  const originHead = await run(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (originHead.ok) {
    const ref = originHead.stdout.trim();
    const name = ref.startsWith('origin/') ? ref.slice('origin/'.length) : ref;
    if (name.length > 0) return name;
  }
  for (const candidate of ['main', 'master']) {
    const exists = await run(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${candidate}`]);
    if (exists.ok) return candidate;
  }
  return null;
}
