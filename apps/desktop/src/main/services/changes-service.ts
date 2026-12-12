import { randomUUID } from 'node:crypto';
import {
  CHANGES_CACHE_MS,
  CHANGES_SCANS_PER_PROJECT,
  CHANGES_SCANS_TOTAL,
  MAX_CHANGES_ENTRIES,
} from '@termhub/shared/constants';
import type {
  ChangeEntry,
  ChangesDiffRequest,
  ChangesListing,
  ChangesListRequest,
  ChangesRevealRequest,
  FileDiff,
} from '@termhub/shared';
import type { ChangesScan, GitChangesClient, ScannedEntry } from '@termhub/git';
import type { Logger } from '../logger';
import { NotOnDiskError, OutsideRepositoryError, ProjectNotFoundError, StaleScanError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

/** Fixed, user-safe reasons (never Git output, a path or a file name). */
export const CHANGES_UNEXPECTED_LIST_REASON = 'Unexpected error while reading the changes.';
export const CHANGES_CANCELLED_LIST_REASON = 'Reading the changes was interrupted.';
export const CHANGES_UNEXPECTED_DIFF_REASON = 'Unexpected error while reading the diff.';

export interface ChangesServiceDeps {
  database: DatabaseProvider;
  client: GitChangesClient;
  logger: Logger;
  /**
   * "Reveal in Finder": shows the item, never opens nor runs it
   * (production: `shell.showItemInFolder`; tests: a recorder).
   */
  showItemInFolder: (absolutePath: string) => void;
  now?: () => number;
  cacheMs?: number;
  /** Scan id generator (default crypto.randomUUID). */
  newScanId?: () => string;
  scansPerProject?: number;
  scansTotal?: number;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected result: ${typeof value}`);
}

/** What Main keeps of a listing so that diff / reveal designate a file by id only. */
interface ScanRecord {
  projectId: string;
  /** Project path the scan was run in (a relocated project makes its scans stale). */
  directory: string;
  root: string;
  headOid: string | null;
  entries: readonly ScannedEntry[];
}

interface CacheEntry {
  directory: string;
  listing: ChangesListing;
  at: number;
}

type ResolvedEntry = { record: ScanRecord; entry: ScannedEntry };

/**
 * READ-ONLY File Changes Explorer (Agent Intelligence phase 1).
 *
 * - The renderer never sends a path. `list` resolves the project's folder from
 *   the database; `diff` / `reveal` designate a file by (scanId, entryId) of a
 *   scan Main produced and still holds (registry: CHANGES_SCANS_PER_PROJECT per
 *   project, CHANGES_SCANS_TOTAL overall, oldest evicted first).
 * - `list`: short cache (CHANGES_CACHE_MS) unless `force`, one run per project
 *   at a time (a forced call while one runs shares it).
 * - `diff`: one in-flight request per window (webContents id); a newer one
 *   aborts the previous, which resolves `cancelled`. Unknown ids -> `stale`.
 * - `reveal`: `showItemInFolder` only (the file is never opened nor run).
 * - Logs: state + duration only; never a path, branch, file name or Git output.
 */
export class ChangesService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<ChangesListing>>();
  /** Insertion order == age (oldest first). */
  private readonly scans = new Map<string, ScanRecord>();
  private readonly diffs = new Map<number, AbortController>();
  private readonly lists = new Set<AbortController>();
  private readonly now: () => number;
  private readonly cacheMs: number;
  private readonly newScanId: () => string;
  private readonly scansPerProject: number;
  private readonly scansTotal: number;

  constructor(private readonly deps: ChangesServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.cacheMs = deps.cacheMs ?? CHANGES_CACHE_MS;
    this.newScanId = deps.newScanId ?? randomUUID;
    this.scansPerProject = Math.max(1, deps.scansPerProject ?? CHANGES_SCANS_PER_PROJECT);
    this.scansTotal = Math.max(1, deps.scansTotal ?? CHANGES_SCANS_TOTAL);
  }

  async list(req: ChangesListRequest): Promise<ChangesListing> {
    const { projectId } = req;
    const directory = this.projectPath(projectId);
    if (!req.force) {
      const cached = this.cache.get(projectId);
      if (cached && cached.directory === directory && this.now() - cached.at < this.cacheMs && this.isServable(cached.listing)) {
        return cached.listing;
      }
    }
    // A run already in flight is at least as fresh as a forced one would be.
    const running = this.inFlight.get(projectId);
    if (running) return running;

    const run = this.run(projectId, directory, req.force === true).finally(() => this.inFlight.delete(projectId));
    this.inFlight.set(projectId, run);
    return run;
  }

  async diff(req: ChangesDiffRequest, senderId: number): Promise<FileDiff> {
    const ids = { scanId: req.scanId, entryId: req.entryId };
    const resolved = this.resolveEntry(req);
    if (!resolved) return { kind: 'stale', ...ids };
    const { record, entry } = resolved;

    // One diff per window: the newer request supersedes (and kills) the older one.
    this.diffs.get(senderId)?.abort();
    const controller = new AbortController();
    this.diffs.set(senderId, controller);
    const started = this.now();
    try {
      let result: Awaited<ReturnType<GitChangesClient['fileDiff']>>;
      try {
        result = await this.deps.client.fileDiff(entry, {
          root: record.root,
          headOid: record.headOid,
          signal: controller.signal,
        });
      } catch {
        result = { kind: 'error', reason: CHANGES_UNEXPECTED_DIFF_REASON, base: null };
      }
      if (controller.signal.aborted || result.kind === 'cancelled') return { kind: 'cancelled', ...ids };
      const identity = { ...ids, fingerprint: entry.fingerprint, checkedAt: this.now() };
      switch (result.kind) {
        case 'stale':
          return { kind: 'stale', ...ids };
        case 'error':
          this.deps.logger.warn('changes diff failed', { state: 'error', durationMs: this.now() - started });
          return { kind: 'error', reason: result.reason, ...identity };
        case 'conflict':
          return { kind: 'conflict', conflict: result.conflict, ...identity };
        case 'binary':
          return { kind: 'binary', base: result.base, ...identity };
        case 'too-large':
          return { kind: 'too-large', base: result.base, bytes: result.bytes, ...identity };
        case 'text':
          return {
            kind: 'text',
            base: result.base,
            hunks: result.hunks,
            modeChange: result.modeChange,
            symlink: result.symlink,
            truncated: result.truncated,
            encoding: result.encoding,
            ...identity,
          };
        default:
          return assertNever(result);
      }
    } finally {
      if (this.diffs.get(senderId) === controller) this.diffs.delete(senderId);
    }
  }

  async reveal(req: ChangesRevealRequest): Promise<void> {
    const resolved = this.resolveEntry(req);
    if (!resolved) throw new StaleScanError();
    let target: Awaited<ReturnType<GitChangesClient['resolveRevealPath']>>;
    try {
      target = await this.deps.client.resolveRevealPath(resolved.record.root, resolved.entry.path);
    } catch {
      this.deps.logger.warn('changes reveal failed', { state: 'error' });
      // Generic message on purpose: a filesystem error message could carry a path.
      throw new Error('reveal failed');
    }
    if (!target.ok) {
      throw target.reason === 'outside-repository' ? new OutsideRepositoryError() : new NotOnDiskError();
    }
    this.deps.showItemInFolder(target.absolutePath);
  }

  /** Aborts the in-flight diff of a window (e.g. its webContents was destroyed). */
  releaseSender(senderId: number): void {
    this.diffs.get(senderId)?.abort();
    this.diffs.delete(senderId);
  }

  /** Shutdown: kills every running Git process of this service and forgets the scans. */
  dispose(): void {
    for (const controller of this.diffs.values()) controller.abort();
    for (const controller of this.lists) controller.abort();
    this.diffs.clear();
    this.lists.clear();
    this.scans.clear();
    this.cache.clear();
  }

  private async run(projectId: string, directory: string, force: boolean): Promise<ChangesListing> {
    const started = this.now();
    const controller = new AbortController();
    this.lists.add(controller);
    let scan: Awaited<ReturnType<GitChangesClient['changes']>>;
    try {
      scan = await this.deps.client.changes(directory, force ? { signal: controller.signal, force } : { signal: controller.signal });
    } catch {
      // The client never rejects by contract; keep the promise of "a state" anyway.
      scan = { state: 'error', reason: CHANGES_UNEXPECTED_LIST_REASON, checkedAt: this.now() };
    } finally {
      this.lists.delete(controller);
    }
    const listing = this.toListing(projectId, directory, scan);
    const at = this.now();
    if (listing.state === 'error' || listing.state === 'unavailable') {
      this.deps.logger.warn('changes list failed', { state: listing.state, durationMs: at - started });
    }
    this.prune(at);
    this.cache.set(projectId, { directory, listing, at });
    return listing;
  }

  private toListing(
    projectId: string,
    directory: string,
    scan: Awaited<ReturnType<GitChangesClient['changes']>>,
  ): ChangesListing {
    switch (scan.state) {
      case 'not-repository':
      case 'missing':
        return { state: scan.state, projectId, checkedAt: scan.checkedAt };
      case 'unavailable':
      case 'error':
        return { state: scan.state, projectId, reason: scan.reason, checkedAt: scan.checkedAt };
      case 'cancelled':
        // Only dispose() aborts a listing: report a fixed error, never a stale success.
        return { state: 'error', projectId, reason: CHANGES_CANCELLED_LIST_REASON, checkedAt: scan.checkedAt };
      case 'repository':
        return this.registerScan(projectId, directory, scan);
    }
  }

  private registerScan(
    projectId: string,
    directory: string,
    scan: Extract<ChangesScan, { state: 'repository' }>,
  ): ChangesListing {
    // Defensive: the engine already caps; ids must stay within `e\d{1,5}`.
    const scanned = scan.entries.slice(0, MAX_CHANGES_ENTRIES);
    const scanId = this.newScanId();
    const entries: ChangeEntry[] = scanned.map((entry, index) => ({ ...entry, id: `e${index}` }));
    this.scans.set(scanId, { projectId, directory, root: scan.root, headOid: scan.headOid, entries: scanned });
    this.evict(projectId);
    return {
      ...scan,
      state: 'repository',
      projectId,
      scanId,
      entries,
      truncated: scan.truncated || scanned.length < scan.entries.length,
    };
  }

  /** Keeps the newest scans: per project first, then overall. */
  private evict(projectId: string): void {
    const ofProject = [...this.scans].filter(([, record]) => record.projectId === projectId);
    for (const [scanId] of ofProject.slice(0, Math.max(0, ofProject.length - this.scansPerProject))) {
      this.scans.delete(scanId);
    }
    for (const scanId of this.scans.keys()) {
      if (this.scans.size <= this.scansTotal) break;
      this.scans.delete(scanId);
    }
  }

  /** A cached repository listing is only served while its scan is still held (else diff would be stale). */
  private isServable(listing: ChangesListing): boolean {
    return listing.state !== 'repository' || this.scans.has(listing.scanId);
  }

  /** Drops expired entries so the cache never grows with projects no longer shown. */
  private prune(now: number): void {
    for (const [key, entry] of this.cache) {
      if (now - entry.at >= this.cacheMs) this.cache.delete(key);
    }
  }

  /**
   * The scanned entry designated by (projectId, scanId, entryId), or null when
   * any of them is unknown, no longer held, or the project was removed or
   * relocated since the scan.
   */
  private resolveEntry(req: ChangesDiffRequest): ResolvedEntry | null {
    const record = this.scans.get(req.scanId);
    if (!record || record.projectId !== req.projectId) return null;
    const project = requireDatabase(this.deps.database).projects.get(req.projectId);
    if (!project || project.path !== record.directory) return null;
    const index = Number(req.entryId.slice(1));
    if (!Number.isSafeInteger(index) || req.entryId !== `e${index}`) return null;
    const entry = record.entries[index];
    return entry ? { record, entry } : null;
  }

  private projectPath(projectId: string): string {
    const project = requireDatabase(this.deps.database).projects.get(projectId);
    if (!project) throw new ProjectNotFoundError();
    return project.path;
  }
}
