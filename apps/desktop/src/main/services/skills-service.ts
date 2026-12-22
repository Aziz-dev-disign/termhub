import { randomUUID } from 'node:crypto';
import { watch as fsWatch } from 'node:fs';
import { z } from 'zod';
import {
  MAX_SKILLS_ENTRIES,
  SKILL_INDEX_DESCRIPTION_CHARS,
  SKILLS_CACHE_MS,
  SKILLS_INDEX_PREFERENCE_KEY,
  SKILLS_SCANS_TOTAL,
  SKILLS_WATCH_DEBOUNCE_MS,
} from '@termhub/shared/constants';
import {
  SKILL_AGENTS,
  SKILL_FORMATS,
  SKILL_SCOPES,
  type AgentInfo,
  type SkillAgent,
  type SkillContent,
  type SkillsEntryRequest,
  type SkillsInvalidatedEvent,
  type SkillsListing,
  type SkillsListRequest,
  type SkillsReady,
  type SkillsWatchRequest,
} from '@termhub/shared';
import type { SkillRecord, SkillRoots, SkillsEngine, SkillsIndexSnapshot, SkillsScanResult } from '@termhub/agents';
import type { JsonValue } from '@termhub/database';
import type { GitClient } from '@termhub/git';
import type { Logger } from '../logger';
import { DatabaseUnavailableError, NotOnDiskError, OutsideSkillRootError, ProjectNotFoundError, StaleScanError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

/** Fixed, user-safe messages (never a path, a skill name or file content). */
export const SKILLS_UNEXPECTED_LIST_MESSAGE = 'Unexpected error while reading the skills.';
export const SKILLS_CANCELLED_LIST_MESSAGE = 'Reading the skills was interrupted.';
export const SKILLS_UNEXPECTED_READ_MESSAGE = 'Unexpected error while reading this skill.';
export const SKILLS_CANCELLED_READ_MESSAGE = 'Reading this skill was interrupted.';

/** Default bound on waiting for agent detection (it has its own cache and timeouts). */
const AGENTS_DETECTION_TIMEOUT_MS = 5_000;

/** Minimal `fs.FSWatcher` surface used by the service (injectable for tests). */
export interface SkillsWatcher {
  close(): void;
  on(event: 'error', listener: (error: unknown) => void): unknown;
}

export type SkillsWatchFactory = (root: string, listener: () => void) => SkillsWatcher;

/** Production watcher: recursive FSEvents watch, never keeps the process alive. */
export const defaultSkillsWatchFactory: SkillsWatchFactory = (root, listener) =>
  fsWatch(root, { recursive: true, persistent: false }, () => listener());

export type SkillsInvalidatedSender = (event: SkillsInvalidatedEvent) => void;

export interface SkillsServiceDeps {
  database: DatabaseProvider;
  engine: SkillsEngine;
  /** Read at each scan (Windows: the WSL home is only known once WSL is ready). */
  roots: SkillRoots | (() => SkillRoots);
  /** Shared Git client: repository root of a project (walk-up bound of project skills). */
  git: Pick<GitClient, 'status'>;
  /** Agent detection (AgentRegistry.list: cached). Information only. */
  listAgents: () => Promise<readonly AgentInfo[]>;
  logger: Logger;
  /** "Reveal in Finder": shows the item, never opens nor runs it. */
  showItemInFolder: (absolutePath: string) => void;
  watchFactory?: SkillsWatchFactory;
  now?: () => number;
  cacheMs?: number;
  debounceMs?: number;
  scansTotal?: number;
  agentsTimeoutMs?: number;
  newScanId?: () => string;
}

/** Validation of the persisted index (D9): anything else is ignored, never repaired. */
const SnapshotSchema = z.object({
  version: z.literal(1),
  indexedAt: z.number().int().nonnegative(),
  items: z
    .array(
      z.object({
        key: z.string().min(1).max(8192),
        agent: z.enum(SKILL_AGENTS),
        format: z.enum(SKILL_FORMATS),
        scope: z.enum(SKILL_SCOPES),
        name: z.string().max(4096),
        description: z.string().max(SKILL_INDEX_DESCRIPTION_CHARS).nullable(),
        path: z.string().min(1).max(8192),
        fingerprint: z.string().min(1).max(512),
      }),
    )
    .max(MAX_SKILLS_ENTRIES),
});

export function parseSkillsSnapshot(value: unknown): SkillsIndexSnapshot | null {
  const parsed = SnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type ScopeKey = string;
const GLOBAL_SCOPE: ScopeKey = 'global';

interface ScanEntryRecord {
  key: ScopeKey;
  records: readonly SkillRecord[];
}

interface CacheEntry {
  listing: SkillsReady;
  at: number;
}

interface InFlight {
  promise: Promise<SkillsListing>;
  controller: AbortController;
}

interface WatchState {
  key: ScopeKey;
  projectId: string | null;
  send: SkillsInvalidatedSender;
  watchers: Map<string, SkillsWatcher>;
  timer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
}

function scopeKey(projectId: string | null): ScopeKey {
  return projectId ?? GLOBAL_SCOPE;
}

function installedOf(info: AgentInfo | undefined): boolean | null {
  if (!info) return null;
  switch (info.status) {
    case 'available':
    case 'unsupported':
      return true;
    case 'missing':
      return false;
    default:
      return null;
  }
}

function sameRoots(a: ReadonlySet<string>, b: readonly string[]): boolean {
  return a.size === b.length && b.every((root) => a.has(root));
}

/**
 * READ-ONLY Skills Explorer (Agent Intelligence phase 2).
 *
 * - The renderer never sends a path. `list` scans the engine-defined locations
 *   (global, plus the project's when `projectId` is given); `read` / `reveal`
 *   designate a skill by (scanId, entryId) of a scan Main still holds (the last
 *   SKILLS_SCANS_TOTAL; older -> STALE_SCAN).
 * - `list`: SKILLS_CACHE_MS cache per scope unless `force`; one scan per scope
 *   at a time (a forced call supersedes the running one, whose callers get the
 *   newer result). Scans are serialized: each merges into one persisted index.
 * - The index (metadata only, never content) is persisted in `preferences`.
 * - `watch`: while a window shows the view, the scope's existing location
 *   roots are watched; changes are coalesced into one `skills:invalidated`
 *   sent to that window only.
 * - Logs: states, counts, durations only; never a path, a name or content.
 */
export class SkillsService {
  private readonly cache = new Map<ScopeKey, CacheEntry>();
  private readonly inFlight = new Map<ScopeKey, InFlight>();
  /** Insertion order == age (oldest first). */
  private readonly scans = new Map<string, ScanEntryRecord>();
  /** Latest watch roots of each scope (from its latest ready scan). */
  private readonly latestRoots = new Map<ScopeKey, readonly string[]>();
  private readonly reads = new Map<number, AbortController>();
  private readonly watches = new Map<number, WatchState>();
  /** Serializes scans (each one writes the merged index). */
  private tail: Promise<unknown> = Promise.resolve();
  /** Latest known index: loaded once from the database, then kept in memory. */
  private snapshot: SkillsIndexSnapshot | null = null;
  private snapshotLoaded = false;
  private disposed = false;
  private readonly now: () => number;
  private readonly cacheMs: number;
  private readonly debounceMs: number;
  private readonly scansTotal: number;
  private readonly agentsTimeoutMs: number;
  private readonly newScanId: () => string;
  private readonly watchFactory: SkillsWatchFactory;

  constructor(private readonly deps: SkillsServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.cacheMs = deps.cacheMs ?? SKILLS_CACHE_MS;
    this.debounceMs = deps.debounceMs ?? SKILLS_WATCH_DEBOUNCE_MS;
    this.scansTotal = Math.max(1, deps.scansTotal ?? SKILLS_SCANS_TOTAL);
    this.agentsTimeoutMs = deps.agentsTimeoutMs ?? AGENTS_DETECTION_TIMEOUT_MS;
    this.newScanId = deps.newScanId ?? randomUUID;
    this.watchFactory = deps.watchFactory ?? defaultSkillsWatchFactory;
  }

  async list(req: SkillsListRequest): Promise<SkillsListing> {
    const { projectId } = req;
    // Unknown project -> PROJECT_NOT_FOUND (also checks the database is open).
    if (projectId !== null) this.projectPath(projectId);
    const key = scopeKey(projectId);
    if (!req.force) {
      const cached = this.cache.get(key);
      if (cached && this.now() - cached.at < this.cacheMs && this.scans.has(cached.listing.scanId)) {
        return cached.listing;
      }
      const running = this.inFlight.get(key);
      if (running) return running.promise;
    } else {
      // A forced scan supersedes the running one (it may predate the change).
      this.supersede(key);
    }
    return this.start(key, projectId);
  }

  async read(req: SkillsEntryRequest, senderId: number): Promise<SkillContent> {
    const record = this.resolveRecord(req);
    const ids = { scanId: req.scanId, entryId: req.entryId };
    // One read per window: the newer request supersedes (and aborts) the older one.
    this.reads.get(senderId)?.abort();
    const controller = new AbortController();
    this.reads.set(senderId, controller);
    const started = this.now();
    try {
      let content: Awaited<ReturnType<SkillsEngine['read']>>;
      try {
        content = await this.deps.engine.read(record, { signal: controller.signal, now: this.now });
      } catch {
        this.deps.logger.warn('skills read failed', { state: 'error', durationMs: this.now() - started });
        return {
          kind: 'error',
          message: SKILLS_UNEXPECTED_READ_MESSAGE,
          fingerprint: record.entry.fingerprint,
          checkedAt: this.now(),
          ...ids,
        };
      }
      if (controller.signal.aborted) {
        return {
          kind: 'error',
          message: SKILLS_CANCELLED_READ_MESSAGE,
          fingerprint: record.entry.fingerprint,
          checkedAt: this.now(),
          ...ids,
        };
      }
      return { ...content, ...ids };
    } finally {
      if (this.reads.get(senderId) === controller) this.reads.delete(senderId);
    }
  }

  async reveal(req: SkillsEntryRequest): Promise<void> {
    const record = this.resolveRecord(req);
    let target: Awaited<ReturnType<SkillsEngine['resolveRevealPath']>>;
    try {
      target = await this.deps.engine.resolveRevealPath(record);
    } catch {
      this.deps.logger.warn('skills reveal failed', { state: 'error' });
      // Generic message on purpose: a filesystem error message could carry a path.
      throw new Error('reveal failed');
    }
    if (!target.ok) {
      throw target.reason === 'outside-skill-root' ? new OutsideSkillRootError() : new NotOnDiskError();
    }
    this.deps.showItemInFolder(target.absolutePath);
  }

  /**
   * The Skills view of a window is visible (`active`) or not. While active,
   * the scope's location roots are watched for that window only.
   */
  async watch(req: SkillsWatchRequest, senderId: number, send: SkillsInvalidatedSender): Promise<void> {
    const key = scopeKey(req.projectId);
    const existing = this.watches.get(senderId);
    if (!req.active) {
      this.stopWatch(senderId);
      return;
    }
    if (existing && existing.key === key) {
      existing.send = send;
      return;
    }
    this.stopWatch(senderId);
    if (this.disposed) return;
    const state: WatchState = {
      key,
      projectId: req.projectId,
      send,
      watchers: new Map(),
      timer: null,
      stopped: false,
    };
    this.watches.set(senderId, state);
    let roots = this.latestRoots.get(key);
    if (!roots) {
      try {
        await this.list({ projectId: req.projectId });
      } catch (err) {
        // Unknown project / database unavailable: nothing is watched.
        if (this.watches.get(senderId) === state) this.stopWatch(senderId);
        throw err;
      }
      roots = this.latestRoots.get(key) ?? [];
    }
    if (state.stopped) return;
    this.arm(state, roots);
  }

  /** A window went away: aborts its read and closes its watchers. */
  releaseSender(senderId: number): void {
    this.reads.get(senderId)?.abort();
    this.reads.delete(senderId);
    this.stopWatch(senderId);
  }

  /** Shutdown: aborts scans and reads, closes every watcher and timer, forgets the scans. */
  dispose(): void {
    this.disposed = true;
    for (const controller of this.reads.values()) controller.abort();
    for (const running of this.inFlight.values()) running.controller.abort();
    for (const senderId of [...this.watches.keys()]) this.stopWatch(senderId);
    this.reads.clear();
    this.inFlight.clear();
    this.scans.clear();
    this.cache.clear();
    this.latestRoots.clear();
  }

  // -------------------------------------------------------------------------
  // Scans
  // -------------------------------------------------------------------------

  private supersede(key: ScopeKey): void {
    const running = this.inFlight.get(key);
    if (!running) return;
    this.inFlight.delete(key);
    running.controller.abort();
  }

  private start(key: ScopeKey, projectId: string | null): Promise<SkillsListing> {
    const controller = new AbortController();
    const promise: Promise<SkillsListing> = this.run(key, projectId, controller)
      .finally(() => {
        if (this.inFlight.get(key)?.promise === promise) this.inFlight.delete(key);
      })
      .then((result) =>
        // Superseded (forced scan, invalidation): the callers get the newer scan.
        result === 'superseded' ? this.list({ projectId }) : result,
      );
    this.inFlight.set(key, { promise, controller });
    return promise;
  }

  private async run(
    key: ScopeKey,
    projectId: string | null,
    controller: AbortController,
  ): Promise<SkillsListing | 'superseded'> {
    const previousTurn = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => (release = resolve));
    try {
      await previousTurn.catch(() => undefined);
      return await this.scanOnce(key, projectId, controller);
    } finally {
      release();
    }
  }

  private async scanOnce(
    key: ScopeKey,
    projectId: string | null,
    controller: AbortController,
  ): Promise<SkillsListing | 'superseded'> {
    const errorListing = (message: string): SkillsListing => ({
      state: 'error',
      projectId,
      message,
      checkedAt: this.now(),
    });
    if (this.disposed) return errorListing(SKILLS_CANCELLED_LIST_MESSAGE);
    if (controller.signal.aborted) return 'superseded';

    const started = this.now();
    // Agent detection runs alongside the scan (cached; bounded wait).
    const agentsPromise = this.detectAgents();
    let result: SkillsScanResult;
    try {
      const project = projectId === null ? null : await this.projectScope(projectId);
      const previous = this.loadSnapshot();
      result = await this.deps.engine.scan({
        roots: typeof this.deps.roots === 'function' ? this.deps.roots() : this.deps.roots,
        project,
        previous,
        signal: controller.signal,
        now: this.now,
      });
    } catch (err) {
      if (err instanceof ProjectNotFoundError || err instanceof DatabaseUnavailableError) throw err;
      result = { state: 'error', reason: 'unexpected', checkedAt: this.now() };
    }

    if (result.state === 'cancelled' || controller.signal.aborted) {
      if (this.disposed) return errorListing(SKILLS_CANCELLED_LIST_MESSAGE);
      return 'superseded';
    }
    if (result.state === 'error') {
      this.deps.logger.warn('skills list failed', { state: 'error', durationMs: this.now() - started });
      return errorListing(SKILLS_UNEXPECTED_LIST_MESSAGE);
    }

    const indexedBefore = this.snapshot?.indexedAt ?? null;
    this.storeSnapshot(result.snapshot);
    const agents = await agentsPromise;
    const listing = this.registerScan(key, projectId, result, indexedBefore, agents);
    this.deps.logger.info('skills listed', {
      state: 'ready',
      entries: listing.entries.length,
      removed: listing.removed.length,
      locations: listing.locations.length,
      truncated: listing.truncated,
      durationMs: this.now() - started,
    });
    this.updateRoots(key, result.watchRoots);
    return listing;
  }

  private registerScan(
    key: ScopeKey,
    projectId: string | null,
    result: Extract<SkillsScanResult, { state: 'ready' }>,
    indexedBefore: number | null,
    agents: SkillsReady['agents'],
  ): SkillsReady {
    // Defensive: the engine already caps; ids must stay within `k\d{1,5}`.
    const records = result.records.slice(0, MAX_SKILLS_ENTRIES);
    const scanId = this.newScanId();
    this.scans.set(scanId, { key, records });
    for (const id of this.scans.keys()) {
      if (this.scans.size <= this.scansTotal) break;
      this.scans.delete(id);
    }
    const listing: SkillsReady = {
      state: 'ready',
      projectId,
      scanId,
      checkedAt: result.checkedAt,
      indexedBefore,
      entries: records.map((record) => record.entry),
      removed: result.removed,
      locations: result.locations,
      notIndexed: result.notIndexed,
      truncated: result.truncated || records.length < result.records.length,
      agents,
    };
    const at = this.now();
    for (const [cacheKey, entry] of this.cache) {
      if (at - entry.at >= this.cacheMs) this.cache.delete(cacheKey);
    }
    this.cache.set(key, { listing, at });
    return listing;
  }

  private async projectScope(projectId: string): Promise<{ directory: string; repoRoot: string | null }> {
    const directory = this.projectPath(projectId);
    let repoRoot: string | null = null;
    try {
      const status = await this.deps.git.status(directory);
      repoRoot = status.state === 'repository' ? status.root : null;
    } catch {
      // Git problems never fail the listing: no walk-up bound beyond the project.
      repoRoot = null;
    }
    return { directory, repoRoot };
  }

  private async detectAgents(): Promise<SkillsReady['agents']> {
    const unknown = SKILL_AGENTS.map((agent) => ({ agent, installed: null }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), this.agentsTimeoutMs);
      });
      const infos = await Promise.race([this.deps.listAgents(), timeout]);
      if (!infos) return unknown;
      return SKILL_AGENTS.map((agent: SkillAgent) => ({
        agent,
        installed: installedOf(infos.find((info) => info.agentType === agent)),
      }));
    } catch {
      return unknown;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // -------------------------------------------------------------------------
  // Persisted index (D9)
  // -------------------------------------------------------------------------

  private loadSnapshot(): SkillsIndexSnapshot | null {
    if (this.snapshotLoaded) return this.snapshot;
    const db = this.deps.database.database;
    // Database unavailable: retry on the next scan, keep the in-memory index meanwhile.
    if (!db) return this.snapshot;
    this.snapshotLoaded = true;
    try {
      const stored = db.preferences.get(SKILLS_INDEX_PREFERENCE_KEY)?.value;
      if (stored === undefined) return this.snapshot;
      const parsed = parseSkillsSnapshot(stored);
      if (!parsed) this.deps.logger.warn('skills index ignored', { state: 'invalid' });
      this.snapshot = parsed ?? this.snapshot;
    } catch {
      this.deps.logger.warn('skills index unreadable', { state: 'error' });
    }
    return this.snapshot;
  }

  private storeSnapshot(snapshot: SkillsIndexSnapshot): void {
    this.snapshot = snapshot;
    const db = this.deps.database.database;
    if (!db) return;
    // The in-memory index is the most recent one from now on.
    this.snapshotLoaded = true;
    try {
      db.preferences.set(SKILLS_INDEX_PREFERENCE_KEY, snapshot as unknown as JsonValue);
    } catch {
      this.deps.logger.warn('skills index not saved', { state: 'error' });
    }
  }

  // -------------------------------------------------------------------------
  // Watch
  // -------------------------------------------------------------------------

  private updateRoots(key: ScopeKey, roots: readonly string[]): void {
    this.latestRoots.set(key, [...roots]);
    for (const state of this.watches.values()) {
      if (state.key === key && !sameRoots(new Set(state.watchers.keys()), roots)) this.arm(state, roots);
    }
  }

  /** Watches exactly `roots` (engine-provided location directories) for this window. */
  private arm(state: WatchState, roots: readonly string[]): void {
    if (state.stopped) return;
    const wanted = new Set(roots);
    for (const [root, watcher] of state.watchers) {
      if (!wanted.has(root)) {
        state.watchers.delete(root);
        this.closeWatcher(watcher);
      }
    }
    for (const root of wanted) {
      if (state.watchers.has(root)) continue;
      let watcher: SkillsWatcher;
      try {
        watcher = this.watchFactory(root, () => this.onChange(state));
      } catch {
        this.deps.logger.warn('skills watch failed', { state: 'error' });
        continue;
      }
      watcher.on('error', () => {
        // EMFILE, root removed...: drop this watcher, keep the others.
        if (state.watchers.get(root) === watcher) state.watchers.delete(root);
        this.closeWatcher(watcher);
        this.deps.logger.warn('skills watcher closed', { state: 'error', watchers: state.watchers.size });
      });
      state.watchers.set(root, watcher);
    }
    this.deps.logger.info('skills watch armed', { state: 'active', watchers: state.watchers.size });
  }

  private onChange(state: WatchState): void {
    if (state.stopped || state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = null;
      if (state.stopped) return;
      this.invalidate(state.key);
      try {
        state.send({ projectId: state.projectId, at: this.now() });
      } catch {
        this.deps.logger.warn('skills invalidation not sent', { state: 'error' });
      }
    }, this.debounceMs);
  }

  private invalidate(key: ScopeKey): void {
    this.cache.delete(key);
    // A running scan may predate the change: the next list starts a new one.
    this.supersede(key);
  }

  private stopWatch(senderId: number): void {
    const state = this.watches.get(senderId);
    if (!state) return;
    this.watches.delete(senderId);
    state.stopped = true;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    for (const watcher of state.watchers.values()) this.closeWatcher(watcher);
    state.watchers.clear();
  }

  private closeWatcher(watcher: SkillsWatcher): void {
    try {
      watcher.close();
    } catch {
      // Already closed.
    }
  }

  // -------------------------------------------------------------------------
  // Resolution
  // -------------------------------------------------------------------------

  /** The record designated by (scanId, entryId) of a scan still held, else STALE_SCAN. */
  private resolveRecord(req: SkillsEntryRequest): SkillRecord {
    const scan = this.scans.get(req.scanId);
    if (!scan) throw new StaleScanError();
    const index = Number(req.entryId.slice(1));
    if (!Number.isSafeInteger(index) || req.entryId !== `k${index}`) throw new StaleScanError();
    const record = scan.records[index];
    if (!record || record.entry.id !== req.entryId) throw new StaleScanError();
    return record;
  }

  private projectPath(projectId: string): string {
    const project = requireDatabase(this.deps.database).projects.get(projectId);
    if (!project) throw new ProjectNotFoundError();
    return project.path;
  }
}
