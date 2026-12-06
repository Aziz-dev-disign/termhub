import path from 'node:path';
import type { GitStatus, GitStatusRequest } from '@termhub/shared';
import type { GitClient } from '@termhub/git';
import type { Logger } from '../logger';
import { InvalidRequestError, ProjectNotFoundError, SessionRecordNotFoundError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

/** A status younger than this is served from the cache unless `force`. */
export const GIT_STATUS_CACHE_MS = 1_500;

export interface GitServiceDeps {
  database: DatabaseProvider;
  client: GitClient;
  logger: Logger;
  now?: () => number;
  cacheMs?: number;
  /**
   * Current directory of a LIVE session's shell (tmux `pane_current_path`),
   * or null if unknown. Lets the status follow a `cd` in the terminal.
   * Read-only query; never throws (null on any failure).
   */
  liveWorkingDirectory?: (tmuxSessionName: string) => Promise<string | null>;
}

interface CacheEntry {
  status: GitStatus;
  at: number;
}

/**
 * READ-ONLY Git status for a project or a TermHub session (Phase 7).
 *
 * - The renderer never sends a path: the directory is the project's path or
 *   the session's directory (a live session's current shell directory from
 *   tmux, else its recorded working directory), resolved by Main
 *   (unknown id -> PROJECT_NOT_FOUND / SESSION_RECORD_NOT_FOUND).
 * - One git run per directory at a time (concurrent callers share it), and a
 *   short cache (GIT_STATUS_CACHE_MS) unless `force`.
 * - Git problems never throw: they are states (unavailable / missing /
 *   not-repository / error).
 * - Logs contain the state and a duration only: never a path, branch, file
 *   name or git output.
 */
export class GitService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<GitStatus>>();
  private readonly now: () => number;
  private readonly cacheMs: number;

  constructor(private readonly deps: GitServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.cacheMs = deps.cacheMs ?? GIT_STATUS_CACHE_MS;
  }

  async status(req: GitStatusRequest): Promise<GitStatus> {
    const directory = await this.resolveDirectory(req);
    if (!req.force) {
      const cached = this.cache.get(directory);
      if (cached && this.now() - cached.at < this.cacheMs) return cached.status;
    }
    // A run already in flight is at least as fresh as a forced one would be.
    const running = this.inFlight.get(directory);
    if (running) return running;

    const run = this.run(directory).finally(() => this.inFlight.delete(directory));
    this.inFlight.set(directory, run);
    return run;
  }

  private async run(directory: string): Promise<GitStatus> {
    const started = this.now();
    let status: GitStatus;
    try {
      status = await this.deps.client.status(directory);
    } catch {
      // The client never rejects by contract; keep the promise of "a state" anyway.
      status = { state: 'error', directory, reason: 'Unexpected error while reading the Git status.', checkedAt: this.now() };
    }
    const at = this.now();
    if (status.state === 'error' || status.state === 'unavailable') {
      this.deps.logger.warn('git status failed', { state: status.state, durationMs: at - started });
    }
    this.prune(at);
    this.cache.set(directory, { status, at });
    return status;
  }

  /** Drops expired entries so the cache never grows with directories no longer shown. */
  private prune(now: number): void {
    for (const [key, entry] of this.cache) {
      if (now - entry.at >= this.cacheMs) this.cache.delete(key);
    }
  }

  private async resolveDirectory(req: GitStatusRequest): Promise<string> {
    const db = requireDatabase(this.deps.database);
    if (req.projectId !== undefined) {
      const project = db.projects.get(req.projectId);
      if (!project) throw new ProjectNotFoundError();
      return project.path;
    }
    if (req.sessionId !== undefined) {
      const session = db.sessions.getById(req.sessionId);
      if (!session) throw new SessionRecordNotFoundError();
      // A live session reports the shell's CURRENT directory (follows `cd`);
      // otherwise (or if tmux cannot tell) the recorded working directory.
      if ((session.status === 'running' || session.status === 'detached') && this.deps.liveWorkingDirectory) {
        const live = await this.deps.liveWorkingDirectory(session.tmuxSessionName).catch(() => null);
        if (live && path.isAbsolute(live)) return live;
      }
      return session.workingDirectory;
    }
    // Unreachable after Zod validation (exactly one id).
    throw new InvalidRequestError('Exactly one of projectId or sessionId is required');
  }
}
