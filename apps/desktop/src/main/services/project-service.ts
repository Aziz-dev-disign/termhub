import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import {
  PROJECT_COLORS,
  PROJECT_ICONS,
  type CreateProjectRequest,
  type DeleteProjectRequest,
  type DeleteProjectResult,
  type Project,
  type ProjectAvailability,
  type ProjectColor,
  type ProjectIcon,
  type RelocateProjectRequest,
  type UpdateProjectRequest,
} from '@termhub/shared';
import {
  ProjectPathConflictError,
  type ProjectPatch,
  type ProjectRecord,
  type SessionCounts,
  type TermHubDatabase,
} from '@termhub/database';
import {
  DatabaseUnavailableError,
  ProjectHasLiveSessionsError,
  ProjectHasSessionsError,
  ProjectNotFoundError,
  ProjectPathExistsError,
  RecordUnreadableConflictError,
} from './errors';
import { canonicalizeProjectPath, checkProjectAvailability } from './project-paths';

/** Max length of a project name (mirrors ProjectNameSchema). */
const MAX_PROJECT_NAME_LENGTH = 100;

const NO_SESSIONS: SessionCounts = { total: 0, live: 0 };

/** Source of the open database (DatabaseService in the app). */
export interface DatabaseProvider {
  /** The open database, or null when unavailable. */
  readonly database: TermHubDatabase | null;
}

export interface ProjectServiceDeps {
  database: DatabaseProvider;
  /** Path validation + canonicalization (injectable for tests). */
  canonicalizePath?: (path: string) => Promise<string>;
  /** Availability probe (injectable for tests). */
  checkAvailability?: (path: string) => Promise<ProjectAvailability>;
  generateId?: () => string;
  /**
   * Phase 8 (review fix): called after a committed change of session metadata
   * made here (relocate rebasing working directories), to broadcast
   * `sessions:changed`. Must not throw (guarded anyway).
   */
  onSessionsChanged?: (sessionIds: string[]) => void;
}

/** Returns the open database or throws DatabaseUnavailableError. */
export function requireDatabase(provider: DatabaseProvider): TermHubDatabase {
  const db = provider.database;
  if (!db) throw new DatabaseUnavailableError();
  return db;
}

/**
 * Project Manager business rules (Phase 2).
 *
 * Invariants:
 * - a project's path is canonical (realpath, on-disk case) and unique;
 * - nothing here ever writes to, moves or deletes anything on disk, and
 *   nothing here ever touches tmux: deleting a project only removes metadata.
 *
 * The database handle is re-read after every `await` (the store may close
 * during shutdown); the synchronous parts of each operation run atomically
 * on the Main thread.
 */
export class ProjectService {
  private readonly canonicalizePath: (path: string) => Promise<string>;
  private readonly checkAvailability: (path: string) => Promise<ProjectAvailability>;
  private readonly generateId: () => string;

  constructor(private readonly deps: ProjectServiceDeps) {
    this.canonicalizePath = deps.canonicalizePath ?? canonicalizeProjectPath;
    this.checkAvailability = deps.checkAvailability ?? ((path) => checkProjectAvailability(path));
    this.generateId = deps.generateId ?? randomUUID;
  }

  /** Throws DatabaseUnavailableError when the store is not open. */
  assertAvailable(): void {
    requireDatabase(this.deps.database);
  }

  /** All projects with their on-disk availability (checked in parallel, time-bounded). */
  async list(): Promise<Project[]> {
    const db = this.db();
    const records = db.projects.list();
    const counts = db.sessions.countsByProject();
    const availability = await Promise.all(records.map((record) => this.checkAvailability(record.path)));
    return records.map((record, index) => toProject(record, availability[index] ?? 'inaccessible', counts.get(record.id)));
  }

  async create(req: CreateProjectRequest): Promise<Project> {
    this.db(); // fail fast before touching the file system
    const path = await this.canonicalizePath(req.path);
    const db = this.db();
    assertPathFree(db, path);

    const record = this.withPathConflictMapping(db, path, () =>
      db.projects.create({
        id: this.generateId(),
        name: req.name ?? defaultProjectName(path),
        path,
        color: req.color ?? null,
        icon: req.icon ?? null,
      }),
    );
    // The folder was validated just above.
    return toProject(record, 'available', NO_SESSIONS);
  }

  /** Name / color / icon / favorite only: path changes go through relocate(). */
  async update(req: UpdateProjectRequest): Promise<Project> {
    const db = this.db();
    const patch: ProjectPatch = {};
    if (req.name !== undefined) patch.name = req.name;
    if (req.color !== undefined) patch.color = req.color;
    if (req.icon !== undefined) patch.icon = req.icon;
    if (req.isFavorite !== undefined) patch.isFavorite = req.isFavorite;

    const record = db.projects.update(req.id, patch);
    if (!record) throw new ProjectNotFoundError();
    const counts = db.sessions.countsByProject().get(record.id);
    return toProject(record, await this.checkAvailability(record.path), counts);
  }

  /** Points a project at another folder (e.g. after the folder was moved). */
  async relocate(req: RelocateProjectRequest): Promise<Project> {
    if (!this.db().projects.get(req.id)) throw new ProjectNotFoundError();
    const path = await this.canonicalizePath(req.path);

    const db = this.db();
    const current = db.projects.get(req.id);
    if (!current) throw new ProjectNotFoundError();

    let record = current;
    if (current.path !== path) {
      assertPathFree(db, path);
      const outcome = this.withPathConflictMapping(db, path, () =>
        db.transaction(() => {
          const result = db.projects.update(current.id, { path });
          const rebased = result ? rebaseSessionDirectories(db, current.id, current.path, path) : [];
          return { result, rebased };
        }),
      );
      if (!outcome.result) throw new ProjectNotFoundError();
      record = outcome.result;
      // Committed: the renderers re-list sessions (their working directories changed).
      if (outcome.rebased.length > 0) this.notifySessionsChanged(outcome.rebased);
    }
    const counts = db.sessions.countsByProject().get(record.id);
    return toProject(record, 'available', counts);
  }

  /**
   * Removes a project from TermHub. Never deletes the folder on disk and
   * never kills tmux. Refused while live sessions exist; requires explicit
   * confirmation when non-live session metadata exists.
   */
  delete(req: DeleteProjectRequest): DeleteProjectResult {
    const db = this.db();
    return db.transaction(() => {
      if (!db.projects.get(req.id)) throw new ProjectNotFoundError();
      const counts = db.sessions.countsByProject().get(req.id) ?? NO_SESSIONS;
      if (counts.live > 0) throw new ProjectHasLiveSessionsError(counts.live);
      if (counts.total > 0 && req.confirmDeleteSessionMetadata !== true) {
        throw new ProjectHasSessionsError(counts.total);
      }
      const deletedSessionMetadata = db.sessions.deleteByProject(req.id);
      if (!db.projects.delete(req.id)) throw new ProjectNotFoundError();
      return { deletedProjectId: req.id, deletedSessionMetadata };
    });
  }

  private db(): TermHubDatabase {
    return requireDatabase(this.deps.database);
  }

  private notifySessionsChanged(sessionIds: string[]): void {
    try {
      this.deps.onSessionsChanged?.(sessionIds);
    } catch {
      // Best effort: the change is committed; renderers re-list on their next refresh.
    }
  }

  /**
   * Maps a UNIQUE(path) race (insert/update after the pre-check) to
   * PROJECT_PATH_EXISTS, or RECORD_UNREADABLE_CONFLICT when the holder is an
   * unreadable row.
   */
  private withPathConflictMapping<T>(db: TermHubDatabase, path: string, fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof ProjectPathConflictError || (err instanceof Error && err.name === 'ProjectPathConflictError')) {
        if (db.projects.pathHolder(path) === 'unreadable') throw new RecordUnreadableConflictError('folder');
        throw new ProjectPathExistsError();
      }
      throw err;
    }
  }
}

/**
 * The folder must not be registered yet: PROJECT_PATH_EXISTS for a readable
 * project (named), RECORD_UNREADABLE_CONFLICT for an unreadable row (never
 * echoed).
 */
function assertPathFree(db: TermHubDatabase, path: string): void {
  const existing = db.projects.findByPath(path);
  if (existing) throw new ProjectPathExistsError(existing.name);
  if (db.projects.pathHolder(path) === 'unreadable') throw new RecordUnreadableConflictError('folder');
}

/** Folder name, truncated to the maximum project name length. */
export function defaultProjectName(canonicalPath: string): string {
  const name = basename(canonicalPath).trim();
  return (name.length > 0 ? name : canonicalPath).slice(0, MAX_PROJECT_NAME_LENGTH);
}

function asColor(value: string | null): ProjectColor | null {
  return value !== null && (PROJECT_COLORS as readonly string[]).includes(value) ? (value as ProjectColor) : null;
}

function asIcon(value: string | null): ProjectIcon | null {
  return value !== null && (PROJECT_ICONS as readonly string[]).includes(value) ? (value as ProjectIcon) : null;
}

export function toProject(
  record: ProjectRecord,
  availability: ProjectAvailability,
  counts: SessionCounts | undefined,
): Project {
  return {
    id: record.id,
    name: record.name,
    path: record.path,
    // Values outside the allowlists (older/edited rows) fall back to the UI default.
    color: asColor(record.color),
    icon: asIcon(record.icon),
    isFavorite: record.isFavorite,
    sortOrder: record.sortOrder,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    availability,
    sessionCount: counts?.total ?? 0,
    liveSessionCount: counts?.live ?? 0,
  };
}

/**
 * Phase 8: after "Locate…", the project's sessions whose recorded working
 * directory was the old folder (or inside it) point at the same place under
 * the new folder, so they can be restarted. Only the metadata changes: no
 * tmux session is touched, nothing is started. Sessions working outside the
 * project folder are left as they are. Returns the ids of the sessions changed.
 */
function rebaseSessionDirectories(
  db: TermHubDatabase,
  projectId: string,
  oldPath: string,
  newPath: string,
): string[] {
  const prefix = oldPath.endsWith('/') ? oldPath : `${oldPath}/`;
  const changed: string[] = [];
  for (const session of db.sessions.listByProject(projectId)) {
    const dir = session.workingDirectory;
    if (dir !== oldPath && !dir.startsWith(prefix)) continue;
    const rebased = dir === oldPath ? newPath : `${newPath.replace(/\/$/, '')}/${dir.slice(prefix.length)}`;
    if (db.sessions.update(session.id, { workingDirectory: rebased })) changed.push(session.id);
  }
  return changed;
}
