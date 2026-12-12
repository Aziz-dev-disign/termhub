import { gitBaseArgs } from './environment';
import { diffDriverNeutralizationArgs, filterNeutralizationArgs } from './filters';

/**
 * Agent Intelligence phase 1 — the ONLY place where the argv of a Changes
 * Explorer git invocation is built. Every call is:
 *
 *   gitBaseArgs(root)                       --no-optional-locks -c core.fsmonitor=false -C <root>
 *   -c diff.autoRefreshIndex=false          see below
 *   --literal-pathspecs                     a file name is never a glob or a :(magic) pathspec
 *   filterNeutralizationArgs(filters)       clean / smudge / process emptied, required=false
 *   diffDriverNeutralizationArgs(drivers)   diff.<n>.command= / diff.<n>.textconv=
 *   <command...>
 *   -- <paths...>                           paths only ever after `--`
 *
 * `diff.autoRefreshIndex=false` is REQUIRED for read-only: when the
 * worktree side of `git diff` meets a stat-dirty file it rewrites the index
 * (refresh_index_quietly), ignoring --no-optional-locks / GIT_OPTIONAL_LOCKS=0
 * (proven on git 2.50 by changes.integration.test.ts). Command-line config
 * overrides every config file. Content comparison is unchanged.
 *
 * Only read-only subcommands are built here (rev-parse, config --get-regexp,
 * status, diff). Only options that every supported git understands are used
 * (no --default-prefix / --no-relative: arbitrage A9).
 */
export interface SafeGitContext {
  /** Directory git runs in (`-C`): the repository root once known. */
  root: string;
  /** Configured filter driver names (see parseConfigSubsections). */
  filters: readonly string[];
  /** Configured diff driver names. */
  diffDrivers: readonly string[];
}

export function safeDiffArgs(context: SafeGitContext, command: readonly string[], paths: readonly string[] = []): string[] {
  return [
    ...gitBaseArgs(context.root),
    '-c',
    'diff.autoRefreshIndex=false',
    '--literal-pathspecs',
    ...filterNeutralizationArgs(context.filters),
    ...diffDriverNeutralizationArgs(context.diffDrivers),
    ...command,
    ...(paths.length > 0 ? ['--', ...paths] : []),
  ];
}

/** Context before the drivers are known (rev-parse, config reads): nothing to neutralize yet. */
export function preflightContext(directory: string): SafeGitContext {
  return { root: directory, filters: [], diffDrivers: [] };
}

export const SHOW_TOPLEVEL_COMMAND: readonly string[] = ['rev-parse', '--show-toplevel'];

/** Reading config executes nothing; exit 1 without output = no match. */
export function configRegexpCommand(section: 'filter' | 'diff'): string[] {
  return ['config', '-z', '--get-regexp', `^${section}\\.`];
}

export const STATUS_COMMAND: readonly string[] = [
  'status',
  '--porcelain=v2',
  '--branch',
  '-z',
  '--untracked-files=all',
  '--ignore-submodules=all',
];

/** Options shared by every `git diff` (no external diff, no textconv, no color, no submodule). */
const DIFF_SAFETY: readonly string[] = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all'];

/**
 * Line counts of every entry of one area. `copies`: status reported a copy
 * in this area (status.renames=copies, i.e. `-C`): detect copies the same way
 * so that the copy's counts are relative to its source, like its diff.
 */
export function numstatCommand(cached: boolean, copies = false): string[] {
  return ['diff', ...(cached ? ['--cached'] : []), '--numstat', '-z', '-M', ...(copies ? ['-C'] : []), ...DIFF_SAFETY];
}

/**
 * Patch of one entry. `copies`: also detect copies (`-C -C`, i.e. unmodified
 * sources are considered; cheap because the pathspec limits the diff to the
 * copy and its source).
 */
export function patchCommand(cached: boolean, copies = false): string[] {
  return ['diff', ...(cached ? ['--cached'] : []), ...DIFF_SAFETY, '-M', ...(copies ? ['-C', '-C'] : []), '--unified=3'];
}
