import type { GitStatus } from '@termhub/shared';
import { buildGitEnv } from './environment';
import { locateGit, type GitLocation, type LocateGitOptions } from './locate';
import { GitSpawnError, readGitStatus, type ReadGitStatusOptions } from './status';
import type { GitChangesClient, ReadChanges, ReadFileDiff } from './changes-contract';
import { readChanges as defaultReadChanges } from './changes';
import { readFileDiff as defaultReadFileDiff } from './diff';
import { resolveRevealPath } from './worktree-path';

export interface GitEnvironment {
  /** PATH directories in order (login-shell PATH). */
  pathDirs: readonly string[];
  /** Base environment (PATH, HOME...). GIT_* variables are stripped. */
  env: Readonly<Record<string, string>>;
}

export interface CreateGitClientOptions {
  /** Login-shell environment (Main reuses the agents' cached one). */
  resolveEnvironment: () => Promise<GitEnvironment>;
  /** TERMHUB_GIT_PATH (tests only). */
  explicitPath?: string;
  /** TESTS ONLY: variables applied after the fixed git environment (config isolation). */
  extraEnv?: Readonly<Record<string, string>>;
  /** An `unavailable` location is re-checked after this delay (the user may install git). Default 30 s. */
  unavailableRetryMs?: number;
  now?: () => number;
  /** Overridable for tests. */
  locate?: (options: LocateGitOptions) => Promise<GitLocation>;
  read?: (directory: string, options: ReadGitStatusOptions) => Promise<GitStatus>;
  readChanges?: ReadChanges;
  readFileDiff?: ReadFileDiff;
  timeoutMs?: number;
}

export interface GitClient {
  /** Never rejects for git problems: unavailable / missing / not-repository / error states. */
  status(directory: string): Promise<GitStatus>;
}

interface Located {
  location: GitLocation;
  env: Record<string, string>;
  at: number;
}

/**
 * Locates git once (cached; an `unavailable` result is retried after
 * `unavailableRetryMs`, a vanished executable is re-located at once) and
 * reads statuses with the fixed, sanitized environment.
 */
export const REASON_CHANGES_UNEXPECTED = 'Unexpected error while reading the changes.';
export const REASON_DIFF_UNEXPECTED = 'Unexpected error while reading the diff.';

export function createGitClient(options: CreateGitClientOptions): GitClient & GitChangesClient {
  const now = options.now ?? Date.now;
  const retryMs = options.unavailableRetryMs ?? 30_000;
  const locate = options.locate ?? locateGit;
  const read = options.read ?? readGitStatus;
  const readChanges = options.readChanges ?? defaultReadChanges;
  const readFileDiff = options.readFileDiff ?? defaultReadFileDiff;
  let located: Promise<Located> | null = null;

  const resolve = async (): Promise<Located> => {
    let environment: GitEnvironment;
    try {
      environment = await options.resolveEnvironment();
    } catch {
      environment = { pathDirs: [], env: {} };
    }
    const env = buildGitEnv(environment.env, options.extraEnv);
    const location = await locate({ pathDirs: environment.pathDirs, env, explicitPath: options.explicitPath });
    return { location, env, at: now() };
  };

  const current = async (): Promise<Located> => {
    if (located) {
      const cached = await located;
      if (cached.location.ok || now() - cached.at < retryMs) return cached;
      located = null;
    }
    if (!located) located = resolve();
    return located;
  };

  return {
    async status(directory) {
      const { location, env } = await current();
      if (!location.ok) return { state: 'unavailable', reason: location.reason, checkedAt: now() };
      try {
        return await read(directory, { executable: location.executable, env, now, timeoutMs: options.timeoutMs });
      } catch (error) {
        if (error instanceof GitSpawnError) {
          located = null; // re-locate on the next call
          return { state: 'unavailable', reason: error.message, checkedAt: now() };
        }
        return { state: 'error', directory, reason: 'Unexpected error while reading the Git status.', checkedAt: now() };
      }
    },

    async changes(directory, changeOptions = {}) {
      const { location, env } = await current();
      if (!location.ok) return { state: 'unavailable', reason: location.reason, checkedAt: now() };
      try {
        return await readChanges(directory, {
          executable: location.executable,
          env,
          now,
          timeoutMs: options.timeoutMs,
          signal: changeOptions.signal,
        });
      } catch (error) {
        if (error instanceof GitSpawnError) {
          located = null;
          return { state: 'unavailable', reason: error.message, checkedAt: now() };
        }
        return { state: 'error', reason: REASON_CHANGES_UNEXPECTED, checkedAt: now() };
      }
    },

    async fileDiff(entry, diffOptions) {
      const { location, env } = await current();
      if (!location.ok) return { kind: 'error', reason: location.reason, base: null };
      try {
        return await readFileDiff(entry, {
          executable: location.executable,
          env,
          now,
          timeoutMs: options.timeoutMs,
          signal: diffOptions.signal,
          root: diffOptions.root,
          headOid: diffOptions.headOid,
        });
      } catch (error) {
        if (error instanceof GitSpawnError) {
          located = null;
          return { kind: 'error', reason: error.message, base: null };
        }
        return { kind: 'error', reason: REASON_DIFF_UNEXPECTED, base: null };
      }
    },

    resolveRevealPath,
  };
}
