import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, ProjectPathConflictError, type TermHubDatabase } from '@termhub/database';
import type { IpcErrorCode } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { DatabaseService } from './database-service';
import { DATABASE_UNAVAILABLE_MESSAGE } from './errors';
import { defaultProjectName, ProjectService, type DatabaseProvider } from './project-service';
import { WorkspaceService } from './workspace-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

let dir: string;
let projectsRoot: string;
let dbFile: string;
let db: TermHubDatabase;
let raw: Database.Database;
let provider: { database: TermHubDatabase | null };
let service: ProjectService;
const restorePermissions: string[] = [];

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'termhub-projects-')));
  projectsRoot = join(dir, 'code');
  mkdirSync(projectsRoot);
  dbFile = join(dir, 'data', 'termhub.db');
  db = openDatabase({ filePath: dbFile, migrationsFolder: MIGRATIONS });
  // Second connection to seed session rows (no session writer before Phase 4).
  raw = new Database(dbFile);
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');
  provider = { database: db };
  service = new ProjectService({ database: provider });
});

afterEach(() => {
  while (restorePermissions.length > 0) chmodSync(restorePermissions.pop() as string, 0o755);
  raw.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function folder(name: string): string {
  const path = join(projectsRoot, name);
  mkdirSync(path, { recursive: true });
  return path;
}

let sessionSeq = 0;
function insertSession(projectId: string, status: string, startupConfig: string | null = '{"env":"secret"}'): string {
  sessionSeq += 1;
  const id = `s${sessionSeq}`;
  const now = Date.now();
  raw
    .prepare(
      `INSERT INTO sessions (id, project_id, name, agent_type, working_directory, tmux_session_name, status,
         startup_config, created_at, updated_at, last_active_at)
       VALUES (?, ?, ?, 'shell', ?, ?, ?, ?, ?, ?, NULL)`,
    )
    .run(id, projectId, `Session ${sessionSeq}`, projectsRoot, `termhub_${id}`, status, startupConfig, now + sessionSeq, now);
  return id;
}

async function expectCode(promise: Promise<unknown> | (() => unknown), code: IpcErrorCode): Promise<string> {
  let error: unknown;
  try {
    await (typeof promise === 'function' ? promise() : promise);
  } catch (err) {
    error = err;
  }
  expect(error, `expected ${code}`).toBeDefined();
  const result = toIpcFailure(error);
  if (result.ok) throw new Error('unreachable');
  expect(result.error.code).toBe(code);
  return result.error.message;
}

describe('ProjectService.create', () => {
  it('creates a project with defaults: folder name, null color/icon, uuid, available', async () => {
    const path = folder('hoola-api');
    const project = await service.create({ path });
    expect(project).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      name: 'hoola-api',
      path,
      color: null,
      icon: null,
      isFavorite: false,
      sortOrder: expect.any(Number) as number,
      createdAt: expect.any(Number) as number,
      updatedAt: expect.any(Number) as number,
      availability: 'available',
      sessionCount: 0,
      liveSessionCount: 0,
    });
    expect(db.projects.get(project.id)?.path).toBe(path);
  });

  it('keeps an explicit name, color and icon', async () => {
    const project = await service.create({ path: folder('x'), name: 'ORVANO', color: '#55C58A', icon: 'rocket' });
    expect(project).toMatchObject({ name: 'ORVANO', color: '#55C58A', icon: 'rocket' });
  });

  it('stores the canonical path (symlink target, on-disk case)', async () => {
    const target = folder('Yenga');
    symlinkSync(target, join(dir, 'yenga-link'));
    const project = await service.create({ path: join(dir, 'yenga-link') });
    expect(project.path).toBe(target);
    expect(project.name).toBe('Yenga');
  });

  it('refuses invalid paths with PROJECT_PATH_INVALID and creates nothing', async () => {
    writeFileSync(join(dir, 'file.txt'), 'x');
    const locked = folder('locked');
    chmodSync(locked, 0o000);
    restorePermissions.push(locked);

    expect(await expectCode(service.create({ path: join(dir, 'missing') }), 'PROJECT_PATH_INVALID')).toBe(
      'The folder does not exist.',
    );
    await expectCode(service.create({ path: join(dir, 'file.txt') }), 'PROJECT_PATH_INVALID');
    await expectCode(service.create({ path: locked }), 'PROJECT_PATH_INVALID');
    await expectCode(service.create({ path: '/' }), 'PROJECT_PATH_INVALID');
    await expectCode(service.create({ path: 'relative' }), 'PROJECT_PATH_INVALID');
    expect(db.projects.list()).toEqual([]);
  });

  it('refuses a duplicate folder (same path through a symlink or another case)', async () => {
    const target = folder('YooKaalis');
    await service.create({ path: target, name: 'First' });
    symlinkSync(target, join(dir, 'alias'));
    const message = await expectCode(service.create({ path: join(dir, 'alias') }), 'PROJECT_PATH_EXISTS');
    expect(message).toContain('"First"');
    if (existsSync(join(projectsRoot, 'yookaalis'))) {
      await expectCode(service.create({ path: join(projectsRoot, 'yookaalis') }), 'PROJECT_PATH_EXISTS');
    }
    expect(db.projects.list()).toHaveLength(1);
  });

  it('maps a UNIQUE(path) race to PROJECT_PATH_EXISTS', async () => {
    const path = folder('race');
    // Another create lands between findByPath and insert.
    const racing = new ProjectService({
      database: provider,
      canonicalizePath: async (p) => {
        db.projects.create({ id: 'other', name: 'Other', path: p });
        return p;
      },
    });
    // findByPath now finds it: friendly path.
    await expectCode(racing.create({ path }), 'PROJECT_PATH_EXISTS');

    const findByPath = vi.spyOn(db.projects, 'findByPath').mockReturnValue(undefined);
    await expectCode(service.create({ path }), 'PROJECT_PATH_EXISTS');
    findByPath.mockRestore();
  });

  it('truncates a long folder name to 100 characters', () => {
    expect(defaultProjectName(`/x/${'a'.repeat(150)}`)).toHaveLength(100);
  });
});

describe('ProjectService.list', () => {
  it('returns availability and session counts per project', async () => {
    const a = await service.create({ path: folder('a') });
    const b = await service.create({ path: folder('b') });
    const c = await service.create({ path: folder('c') });
    insertSession(a.id, 'running');
    insertSession(a.id, 'detached');
    insertSession(a.id, 'process_exited');
    insertSession(b.id, 'recovery_required');

    rmSync(join(projectsRoot, 'b'), { recursive: true });
    chmodSync(join(projectsRoot, 'c'), 0o000);
    restorePermissions.push(join(projectsRoot, 'c'));

    const list = await service.list();
    const byId = new Map(list.map((p) => [p.id, p]));
    expect(byId.get(a.id)).toMatchObject({ availability: 'available', sessionCount: 3, liveSessionCount: 2 });
    expect(byId.get(b.id)).toMatchObject({ availability: 'missing', sessionCount: 1, liveSessionCount: 0 });
    expect(byId.get(c.id)).toMatchObject({ availability: 'inaccessible', sessionCount: 0, liveSessionCount: 0 });
    // Listing never removes unavailable projects.
    expect(db.projects.list()).toHaveLength(3);
  });

  it('runs availability checks in parallel (slow volumes do not add up)', async () => {
    await service.create({ path: folder('p1') });
    await service.create({ path: folder('p2') });
    await service.create({ path: folder('p3') });
    let inFlight = 0;
    let maxInFlight = 0;
    const parallel = new ProjectService({
      database: provider,
      checkAvailability: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 20));
        inFlight -= 1;
        return 'inaccessible';
      },
    });
    const list = await parallel.list();
    expect(list.every((p) => p.availability === 'inaccessible')).toBe(true);
    expect(maxInFlight).toBe(3);
  });

  it('maps colors/icons outside the allowlists to null', async () => {
    const project = await service.create({ path: folder('legacy') });
    raw.prepare("UPDATE projects SET color = '#123456', icon = 'evil' WHERE id = ?").run(project.id);
    const [listed] = await service.list();
    expect(listed).toMatchObject({ color: null, icon: null });
  });
});

describe('ProjectService.update', () => {
  it('updates name, color, icon and favorite; null resets color/icon', async () => {
    const project = await service.create({ path: folder('u'), color: '#9B80F5', icon: 'code' });
    const updated = await service.update({ id: project.id, name: 'Renamed', isFavorite: true });
    expect(updated).toMatchObject({ name: 'Renamed', isFavorite: true, color: '#9B80F5', icon: 'code', path: project.path });
    const reset = await service.update({ id: project.id, color: null, icon: null });
    expect(reset).toMatchObject({ color: null, icon: null, name: 'Renamed', isFavorite: true });
    expect(db.projects.get(project.id)).toMatchObject({ name: 'Renamed', color: null, icon: null, isFavorite: true });
  });

  it('reports the current availability and counts', async () => {
    const project = await service.create({ path: folder('gone-soon') });
    insertSession(project.id, 'running');
    rmSync(project.path, { recursive: true });
    const updated = await service.update({ id: project.id, name: 'Still here' });
    expect(updated).toMatchObject({ availability: 'missing', sessionCount: 1, liveSessionCount: 1 });
  });

  it('unknown id -> PROJECT_NOT_FOUND', async () => {
    await expectCode(service.update({ id: crypto.randomUUID(), name: 'x' }), 'PROJECT_NOT_FOUND');
  });
});

describe('ProjectService.relocate', () => {
  it('points a missing project at a new folder (canonicalized)', async () => {
    const project = await service.create({ path: folder('old') });
    rmSync(project.path, { recursive: true });
    const moved = folder('Moved');
    symlinkSync(moved, join(dir, 'moved-link'));
    const relocated = await service.relocate({ id: project.id, path: join(dir, 'moved-link') });
    expect(relocated).toMatchObject({ id: project.id, path: moved, availability: 'available', name: 'old' });
    expect(db.projects.get(project.id)?.path).toBe(moved);
  });

  it('rebases session working directories under the old folder (Phase 8); others untouched', async () => {
    const project = await service.create({ path: folder('proj') });
    const setDir = (id: string, wd: string) => raw.prepare('UPDATE sessions SET working_directory = ? WHERE id = ?').run(wd, id);
    const root = insertSession(project.id, 'recovery_required');
    const sub = insertSession(project.id, 'recovery_required');
    const sibling = insertSession(project.id, 'recovery_required');
    const outside = insertSession(project.id, 'recovery_required');
    setDir(root, project.path);
    setDir(sub, `${project.path}/pkg/a`);
    setDir(sibling, `${project.path}-other`);
    setDir(outside, '/var/elsewhere');
    rmSync(project.path, { recursive: true });
    const moved = folder('proj-moved');
    await service.relocate({ id: project.id, path: moved });
    const wd = (id: string) => db.sessions.getById(id)?.workingDirectory;
    expect(wd(root)).toBe(moved);
    expect(wd(sub)).toBe(`${moved}/pkg/a`);
    expect(wd(sibling)).toBe(`${project.path}-other`);
    expect(wd(outside)).toBe('/var/elsewhere');
  });

  it('same project, same canonical path -> no-op success', async () => {
    const project = await service.create({ path: folder('same') });
    const result = await service.relocate({ id: project.id, path: `${project.path}/` });
    expect(result).toMatchObject({ id: project.id, path: project.path, updatedAt: project.updatedAt });
  });

  it('conflict with another project -> PROJECT_PATH_EXISTS', async () => {
    const a = await service.create({ path: folder('ra'), name: 'Alpha' });
    const b = await service.create({ path: folder('rb') });
    const message = await expectCode(service.relocate({ id: b.id, path: a.path }), 'PROJECT_PATH_EXISTS');
    expect(message).toContain('"Alpha"');
    expect(db.projects.get(b.id)?.path).toBe(b.path);
  });

  it('invalid path -> PROJECT_PATH_INVALID; unknown id -> PROJECT_NOT_FOUND', async () => {
    const project = await service.create({ path: folder('rv') });
    await expectCode(service.relocate({ id: project.id, path: join(dir, 'nowhere') }), 'PROJECT_PATH_INVALID');
    await expectCode(service.relocate({ id: crypto.randomUUID(), path: folder('free') }), 'PROJECT_NOT_FOUND');
  });
});

describe('unreadable records holding a folder (Phase 8 review fix)', () => {
  /** Makes an existing project row unreadable (CHECK-free corruption). */
  function corruptProject(id: string): void {
    raw.prepare('UPDATE projects SET is_favorite = 7 WHERE id = ?').run(id);
  }

  it('create: RECORD_UNREADABLE_CONFLICT (row never echoed); readable holder keeps PROJECT_PATH_EXISTS', async () => {
    const path = folder('held');
    const hidden = await service.create({ path, name: 'Hidden secret name' });
    corruptProject(hidden.id);
    const message = await expectCode(service.create({ path }), 'RECORD_UNREADABLE_CONFLICT');
    expect(message).toBe('An unreadable record already uses this folder. Review unreadable records to remove it.');
    expect(message).not.toContain('Hidden');
    expect(raw.prepare('SELECT count(*) FROM projects').pluck().get()).toBe(1);

    // The UNIQUE race path maps the same way.
    const holder = vi.spyOn(db.projects, 'pathHolder').mockReturnValueOnce('none');
    await expectCode(service.create({ path }), 'RECORD_UNREADABLE_CONFLICT');
    holder.mockRestore();

    // Once the unreadable row is removed, the folder can be added.
    expect(db.projects.deleteUnreadable(hidden.id)).toEqual({ status: 'deleted' });
    await expect(service.create({ path })).resolves.toMatchObject({ path });
  });

  it('relocate: RECORD_UNREADABLE_CONFLICT; nothing changed', async () => {
    const heldPath = folder('held2');
    const hidden = await service.create({ path: heldPath });
    corruptProject(hidden.id);
    const project = await service.create({ path: folder('mine') });
    await expectCode(service.relocate({ id: project.id, path: heldPath }), 'RECORD_UNREADABLE_CONFLICT');
    expect(db.projects.get(project.id)?.path).toBe(project.path);
  });
});

describe('ProjectService.relocate broadcast (Phase 8 review fix)', () => {
  it('notifies sessions:changed with the rebased session ids only after a change', async () => {
    const onSessionsChanged = vi.fn<(ids: string[]) => void>();
    const notifying = new ProjectService({ database: provider, onSessionsChanged });
    const project = await notifying.create({ path: folder('bp') });
    const inside = insertSession(project.id, 'recovery_required');
    const outside = insertSession(project.id, 'recovery_required');
    raw.prepare('UPDATE sessions SET working_directory = ? WHERE id = ?').run(project.path, inside);
    raw.prepare('UPDATE sessions SET working_directory = ? WHERE id = ?').run('/var/elsewhere', outside);

    const first = folder('bp-moved');
    await notifying.relocate({ id: project.id, path: first });
    expect(onSessionsChanged).toHaveBeenCalledTimes(1);
    expect(onSessionsChanged).toHaveBeenCalledWith([inside]);

    // Same path: no change, no broadcast.
    await notifying.relocate({ id: project.id, path: first });
    // Path changed but no session under the old folder: no broadcast.
    raw.prepare('UPDATE sessions SET working_directory = ? WHERE id = ?').run('/var/elsewhere', inside);
    await notifying.relocate({ id: project.id, path: folder('bp-again') });
    expect(onSessionsChanged).toHaveBeenCalledTimes(1);
  });

  it('a throwing listener does not fail the committed relocate', async () => {
    const notifying = new ProjectService({
      database: provider,
      onSessionsChanged: () => {
        throw new Error('boom');
      },
    });
    const project = await notifying.create({ path: folder('bt') });
    const s = insertSession(project.id, 'recovery_required');
    raw.prepare('UPDATE sessions SET working_directory = ? WHERE id = ?').run(project.path, s);
    const moved = folder('bt-moved');
    await expect(notifying.relocate({ id: project.id, path: moved })).resolves.toMatchObject({ path: moved });
    expect(db.sessions.getById(s)?.workingDirectory).toBe(moved);
  });
});

describe('ProjectService.delete', () => {
  it('deletes a project without sessions and NEVER touches the folder on disk', async () => {
    const path = folder('keep-me');
    writeFileSync(join(path, 'main.ts'), 'console.log(1)');
    const project = await service.create({ path });
    expect(service.delete({ id: project.id, confirm: true })).toEqual({ deletedProjectId: project.id, deletedSessionMetadata: 0 });
    expect(db.projects.get(project.id)).toBeUndefined();
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(join(path, 'main.ts'), 'utf8')).toBe('console.log(1)');
  });

  it('non-live sessions: refused without confirmation (with the count), allowed with it', async () => {
    const path = folder('history');
    const project = await service.create({ path });
    insertSession(project.id, 'process_exited');
    insertSession(project.id, 'recovery_required');
    insertSession(project.id, 'error');

    const message = await expectCode(() => service.delete({ id: project.id, confirm: true }), 'PROJECT_HAS_SESSIONS');
    expect(message).toContain('3 saved sessions');
    await expectCode(() => service.delete({ id: project.id, confirm: true, confirmDeleteSessionMetadata: false }), 'PROJECT_HAS_SESSIONS');
    expect(db.projects.get(project.id)).toBeDefined();
    expect(db.sessions.listByProject(project.id)).toHaveLength(3);

    expect(service.delete({ id: project.id, confirm: true, confirmDeleteSessionMetadata: true })).toEqual({
      deletedProjectId: project.id,
      deletedSessionMetadata: 3,
    });
    expect(db.projects.get(project.id)).toBeUndefined();
    expect(raw.prepare('SELECT count(*) FROM sessions').pluck().get()).toBe(0);
    expect(existsSync(path)).toBe(true);
  });

  it('live sessions: always refused, even with confirmation', async () => {
    const project = await service.create({ path: folder('live') });
    insertSession(project.id, 'running');
    insertSession(project.id, 'detached');
    insertSession(project.id, 'process_exited');
    const message = await expectCode(
      () => service.delete({ id: project.id, confirm: true, confirmDeleteSessionMetadata: true }),
      'PROJECT_HAS_LIVE_SESSIONS',
    );
    expect(message).toContain('2 active sessions');
    expect(message).toMatch(/Stop them/);
    await expectCode(() => service.delete({ id: project.id, confirm: true }), 'PROJECT_HAS_LIVE_SESSIONS');
    expect(db.sessions.listByProject(project.id)).toHaveLength(3);
    expect(db.projects.get(project.id)).toBeDefined();
  });

  it('rolls back the session deletion if the project deletion fails', async () => {
    const project = await service.create({ path: folder('atomic') });
    insertSession(project.id, 'process_exited');
    const del = vi.spyOn(db.projects, 'delete').mockImplementation(() => {
      throw new Error('disk I/O error');
    });
    await expectCode(() => service.delete({ id: project.id, confirm: true, confirmDeleteSessionMetadata: true }), 'INTERNAL_ERROR');
    del.mockRestore();
    expect(db.sessions.listByProject(project.id)).toHaveLength(1);
    expect(db.projects.get(project.id)).toBeDefined();
  });

  it('clears the workspace selection of the deleted project', async () => {
    const workspace = new WorkspaceService({ database: provider });
    const project = await service.create({ path: folder('selected') });
    workspace.selectProject(project.id);
    service.delete({ id: project.id, confirm: true });
    expect(workspace.get()).toEqual({ selectedProjectId: null, activeSessionId: null, layout: null });
    expect(db.workspaceState.get().selectedProjectId).toBeNull();
  });

  it('unknown id -> PROJECT_NOT_FOUND', async () => {
    await expectCode(() => service.delete({ id: crypto.randomUUID(), confirm: true }), 'PROJECT_NOT_FOUND');
  });
});

describe('WorkspaceService', () => {
  it('selects a project and persists it across a reopen', async () => {
    const workspace = new WorkspaceService({ database: provider });
    expect(workspace.get()).toEqual({ selectedProjectId: null, activeSessionId: null, layout: null });
    const project = await service.create({ path: folder('ws') });
    expect(workspace.selectProject(project.id)).toEqual({ selectedProjectId: project.id, activeSessionId: null, layout: null });

    db.close();
    db = openDatabase({ filePath: dbFile, migrationsFolder: MIGRATIONS });
    provider.database = db;
    expect(workspace.get()).toEqual({ selectedProjectId: project.id, activeSessionId: null, layout: null });

    expect(workspace.selectProject(null)).toEqual({ selectedProjectId: null, activeSessionId: null, layout: null });
    expect(workspace.get()).toEqual({ selectedProjectId: null, activeSessionId: null, layout: null });
  });

  it('refuses an unknown project and keeps the current selection', async () => {
    const workspace = new WorkspaceService({ database: provider });
    const project = await service.create({ path: folder('ws2') });
    workspace.selectProject(project.id);
    await expectCode(() => workspace.selectProject(crypto.randomUUID()), 'PROJECT_NOT_FOUND');
    expect(workspace.get()).toEqual({ selectedProjectId: project.id, activeSessionId: null, layout: null });
  });

  it('reports a dangling selection as null', () => {
    const workspace = new WorkspaceService({ database: provider });
    const getProject = vi.spyOn(db.projects, 'get').mockReturnValue(undefined);
    vi.spyOn(db.workspaceState, 'get').mockReturnValue({
      selectedProjectId: 'ghost',
      activeSessionId: null,
      layoutConfig: null,
      layoutConfigUnreadable: false,
      updatedAt: 1,
    });
    expect(workspace.get()).toEqual({ selectedProjectId: null, activeSessionId: null, layout: null });
    getProject.mockRestore();
    vi.restoreAllMocks();
  });
});

describe('database unavailable', () => {
  const logger = (): Logger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

  async function expectAllUnavailable(database: DatabaseProvider): Promise<void> {
    const projects = new ProjectService({ database });
    const workspace = new WorkspaceService({ database });
    const id = crypto.randomUUID();
    const calls: Array<() => unknown> = [
      () => projects.assertAvailable(),
      () => projects.list(),
      () => projects.create({ path: projectsRoot }),
      () => projects.update({ id, name: 'x' }),
      () => projects.relocate({ id, path: projectsRoot }),
      () => projects.delete({ id, confirm: true }),
      () => workspace.get(),
      () => workspace.selectProject(null),
      () => workspace.selectSession(null),
    ];
    for (const call of calls) {
      expect(await expectCode(call, 'DATABASE_UNAVAILABLE')).toBe(DATABASE_UNAVAILABLE_MESSAGE);
    }
  }

  it('every operation returns DATABASE_UNAVAILABLE when the store failed to open', async () => {
    writeFileSync(join(dir, 'corrupt.db'), 'not a database '.repeat(100));
    const failed = new DatabaseService({
      filePath: join(dir, 'corrupt.db'),
      migrationsFolder: MIGRATIONS,
      openDatabase,
      logger: logger(),
    });
    expect(failed.open().status).toBe('error');
    await expectAllUnavailable(failed);
  });

  it('every operation returns DATABASE_UNAVAILABLE after the store was closed', async () => {
    const closing = new DatabaseService({
      filePath: join(dir, 'closing.db'),
      migrationsFolder: MIGRATIONS,
      openDatabase,
      logger: logger(),
    });
    expect(closing.open().status).toBe('ready');
    closing.close();
    await expectAllUnavailable(closing);
  });

  it('a create that loses the store while validating the path fails cleanly', async () => {
    const path = folder('late');
    const racing = new ProjectService({
      database: provider,
      canonicalizePath: async (p) => {
        provider.database = null;
        return p;
      },
    });
    await expectCode(racing.create({ path }), 'DATABASE_UNAVAILABLE');
    provider.database = db;
    expect(db.projects.list()).toEqual([]);
  });
});

describe('error mapping safety net', () => {
  it('maps a raw ProjectPathConflictError without leaking its message', () => {
    expect(toIpcFailure(new ProjectPathConflictError('UNIQUE constraint failed: projects.path'))).toEqual({
      ok: false,
      error: { code: 'PROJECT_PATH_EXISTS', message: 'This folder is already registered as a project.' },
    });
  });
});
