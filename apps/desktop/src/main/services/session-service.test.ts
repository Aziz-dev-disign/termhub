/**
 * SessionService integration tests: real SQLite database (temp file, real
 * migrations) and a real tmux engine on a UNIQUE test socket per test (never
 * the `termhub` socket). Sessions run `/bin/sh` for determinism. Every socket
 * and temp directory is removed afterwards.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type SessionRecord, type TermHubDatabase } from '@termhub/database';
import type { CreateTermHubSessionRequest, IpcErrorCode, SessionsChangedEvent } from '@termhub/shared';
import {
  buildTmuxConfig,
  createTerminalEngine,
  resolveTmuxPath,
  TmuxNotFoundError,
  type TerminalEngine,
} from '@termhub/terminal-engine';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { ProjectService } from './project-service';
import { SessionService } from './session-service';
import { TerminalService, type ClientOwner } from './terminal-service';
import { UnreadableRecordsService } from './unreadable-records-service';
import { WorkspaceService } from './workspace-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');
const SIZE = { cols: 100, rows: 30 };

let tmuxPath: string;
let socket: string;
let dir: string;
let projectDir: string;
let db: TermHubDatabase;
let provider: { database: TermHubDatabase | null };
let engine: TerminalEngine;
let terminal: TerminalService;
let service: SessionService;
let broadcast: ReturnType<typeof vi.fn<(event: SessionsChangedEvent) => void>>;
let logger: Logger;
let projectId: string;

function rawTmux(args: readonly string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, TERM: 'xterm-256color' };
  delete env.TMUX;
  delete env.TMUX_PANE;
  return new Promise((resolvePromise, reject) => {
    execFile(tmuxPath, ['-L', socket, '-u', ...args], { env, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(new Error(`tmux ${args[0]}: ${stderr || error.message}`));
      else resolvePromise(stdout);
    });
  });
}

async function waitFor<T>(probe: () => T | undefined | false | Promise<T | undefined | false>, label: string): Promise<T> {
  const deadline = Date.now() + 8000;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function tmuxNames(): Promise<string[]> {
  return (await terminal.listSessions().catch(() => [])).map((s) => s.name);
}

/** tmux's default socket location: $TMUX_TMPDIR (or /tmp)/tmux-<uid>/<name>. */
function socketPath(): string {
  const base = realpathSync.native(process.env['TMUX_TMPDIR'] ?? '/tmp');
  return join(base, `tmux-${process.getuid?.() ?? 0}`, socket);
}

async function killServer(): Promise<void> {
  await rawTmux(['kill-server']).catch(() => undefined);
}

/** Waits until Date.now() is in a later whole second (tmux start times are in seconds). */
async function nextSecond(): Promise<void> {
  const target = (Math.floor(Date.now() / 1000) + 1) * 1000 + 20;
  await new Promise((r) => setTimeout(r, target - Date.now()));
}

async function expectCode(promise: Promise<unknown>, code: IpcErrorCode): Promise<string> {
  let error: unknown;
  try {
    await promise;
  } catch (err) {
    error = err;
  }
  expect(error, `expected ${code}`).toBeDefined();
  const result = toIpcFailure(error);
  if (result.ok) throw new Error('unreachable');
  expect(result.error.code).toBe(code);
  return result.error.message;
}

function createReq(overrides: Partial<CreateTermHubSessionRequest> = {}): CreateTermHubSessionRequest {
  return { projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE, ...overrides };
}

function record(id: string): SessionRecord {
  const r = db.sessions.getById(id);
  if (!r) throw new Error(`no record ${id}`);
  return r;
}

function eventTypes(id: string): string[] {
  return db.sessions
    .listEvents(id)
    .map((e) => e.eventType)
    .reverse();
}

function makeOwner(id = 1) {
  const send = vi.fn<(channel: string, ...args: unknown[]) => void>();
  const owner: ClientOwner = { id, isDestroyed: () => false, send };
  return Object.assign(owner, { send });
}

/** An unlinked managed session that keeps the tmux server alive. */
async function keeper(): Promise<string> {
  return engine.createSession({ id: `keeper-${randomBytes(3).toString('hex')}`, cwd: dir, ...SIZE, command: ['/bin/sh'] });
}

function markerLines(file: string): number {
  if (!existsSync(file)) return 0;
  return readFileSync(file, 'utf8').split('\n').filter((l) => l === 'ran').length;
}

beforeEach(async () => {
  tmuxPath ??= await resolveTmuxPath();
  socket = `termhub-test-${process.pid}-${randomBytes(4).toString('hex')}`;
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'termhub-sessions-')));
  projectDir = join(dir, 'project');
  mkdirSync(projectDir);
  const configFile = join(dir, 'tmux.conf');
  writeFileSync(configFile, buildTmuxConfig());
  engine = createTerminalEngine({ tmuxPath, socketName: socket, configFile });
  terminal = new TerminalService({ createEngine: () => engine, sessionCommand: ['/bin/sh'] });
  db = openDatabase({ filePath: join(dir, 'data', 'termhub.db'), migrationsFolder: MIGRATIONS });
  provider = { database: db };
  broadcast = vi.fn<(event: SessionsChangedEvent) => void>();
  logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  service = new SessionService({ database: provider, terminal, broadcast, logger });
  projectId = (await new ProjectService({ database: provider }).create({ path: projectDir })).id;
});

afterEach(async () => {
  service.dispose();
  await terminal.detachAll();
  await killServer();
  // The socket file may outlive a killed server: remove it (test sockets only).
  if (socket.startsWith('termhub-test-')) rmSync(socketPath(), { force: true });
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------

describe('create', () => {
  it('creates a detached shell session in the project folder, with independent identities', async () => {
    const session = await service.create(createReq());
    expect(session).toMatchObject({
      projectId,
      name: 'Shell 1',
      agentType: 'shell',
      workingDirectory: projectDir,
      status: 'detached',
      startup: { mode: 'shell' },
    });
    expect(session.tmuxSessionName).toMatch(/^termhub_[0-9a-f-]{36}$/);
    expect(session.tmuxSessionName).not.toContain(session.id);
    expect(await tmuxNames()).toEqual([session.tmuxSessionName]);
    const info = await terminal.getSessionInfo(session.tmuxSessionName);
    expect(info.paneCurrentPath).toBe(projectDir);
    expect(record(session.id).startupConfig).toEqual({ version: 1, mode: 'shell' });
    expect(eventTypes(session.id)).toEqual(['created']);
    expect(broadcast).toHaveBeenCalledWith({ sessionIds: [session.id] });

    const second = await service.create(createReq());
    expect(second.name).toBe('Shell 2');
    const named = await service.create(createReq({ name: 'API server' }));
    expect(named.name).toBe('API server');
  });

  it('types the startup command exactly once into the shell; events never contain it', async () => {
    const marker = join(dir, 'marker.txt');
    const command = `echo ran >> ${marker}`;
    const session = await service.create(createReq({ startup: { mode: 'command', command } }));
    expect(session.startup).toEqual({ mode: 'command', command });
    expect(record(session.id).startupConfig).toEqual({ version: 1, mode: 'command', command });
    await waitFor(() => markerLines(marker) === 1, 'marker');
    await new Promise((r) => setTimeout(r, 400));
    expect(markerLines(marker)).toBe(1);
    // The shell is still there after the command (user stays in the shell).
    expect(await tmuxNames()).toContain(session.tmuxSessionName);
    expect(JSON.stringify(db.sessions.listEvents(session.id))).not.toContain(marker);
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(marker);
  });

  it('accepts another existing directory (canonicalized) and rejects invalid ones without creating tmux sessions', async () => {
    const other = join(dir, 'other');
    mkdirSync(other);
    const session = await service.create(createReq({ workingDirectory: `${other}/../other/` }));
    expect(session.workingDirectory).toBe(other);

    await expectCode(service.create(createReq({ workingDirectory: join(dir, 'missing') })), 'WORKING_DIRECTORY_INVALID');
    writeFileSync(join(dir, 'file.txt'), 'x');
    await expectCode(service.create(createReq({ workingDirectory: join(dir, 'file.txt') })), 'WORKING_DIRECTORY_INVALID');
    await expectCode(service.create(createReq({ projectId: crypto.randomUUID() })), 'PROJECT_NOT_FOUND');
    expect(await tmuxNames()).toEqual([session.tmuxSessionName]);
  });

  it('project folder missing -> WORKING_DIRECTORY_INVALID', async () => {
    rmSync(projectDir, { recursive: true });
    await expectCode(service.create(createReq()), 'WORKING_DIRECTORY_INVALID');
    expect(await tmuxNames()).toEqual([]);
  });

  it('kills only the tmux session it created when the insert fails', async () => {
    const other = await keeper();
    const spy = vi.spyOn(db.sessions, 'create').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    await expect(service.create(createReq())).rejects.toThrow('disk full');
    spy.mockRestore();
    expect(await tmuxNames()).toEqual([other]);
    expect(db.sessions.list()).toEqual([]);
  });
});

describe('status transitions', () => {
  it('attach -> running, detach -> detached (tmux attached count), lastActiveAt refreshed', async () => {
    const session = await service.create(createReq());
    const before = record(session.id).lastActiveAt ?? 0;
    broadcast.mockClear();
    const owner = makeOwner();
    const { clientId } = await terminal.attach(owner, { sessionName: session.tmuxSessionName, ...SIZE });
    await service.idle();
    expect(record(session.id).status).toBe('running');
    expect(record(session.id).lastActiveAt).toBeGreaterThanOrEqual(before);
    expect(broadcast).toHaveBeenCalledWith({ sessionIds: [session.id] });

    await terminal.detach(owner, clientId);
    await service.idle();
    expect(record(session.id).status).toBe('detached');
    expect((await service.list()).sessions[0]?.status).toBe('detached');
  });

  it('shell exit while attached -> process_exited immediately (event exited)', async () => {
    await keeper();
    const session = await service.create(createReq());
    const owner = makeOwner();
    await terminal.attach(owner, { sessionName: session.tmuxSessionName, ...SIZE });
    await service.idle();
    await terminal.typeText(session.tmuxSessionName, 'exit', { enter: true });
    await waitFor(() => record(session.id).status === 'process_exited', 'process_exited');
    expect(eventTypes(session.id)).toEqual(['created', 'exited']);
  });

  it('shell exit while detached (server still running) -> process_exited at reconciliation', async () => {
    await keeper();
    const session = await service.create(createReq());
    await terminal.typeText(session.tmuxSessionName, 'exit', { enter: true });
    await waitFor(async () => !(await tmuxNames()).includes(session.tmuxSessionName), 'session end');
    const listing = await service.list();
    expect(listing.sessions[0]?.status).toBe('process_exited');
    expect(eventTypes(session.id)).toEqual(['created', 'exited']);
  });

  it('lost with its tmux server (no server running) -> recovery_required, idempotent', async () => {
    const session = await service.create(createReq());
    await killServer();
    broadcast.mockClear();
    const first = await service.reconcile();
    expect(first).toEqual({ reconciled: true, changedSessionIds: [session.id] });
    expect(record(session.id).status).toBe('recovery_required');
    expect(eventTypes(session.id)).toEqual(['created', 'lost']);
    expect(broadcast).toHaveBeenCalledTimes(1);

    const updatedAt = record(session.id).updatedAt;
    broadcast.mockClear();
    expect(await service.reconcile()).toEqual({ reconciled: true, changedSessionIds: [] });
    await service.list();
    expect(record(session.id).updatedAt).toBe(updatedAt);
    expect(eventTypes(session.id)).toEqual(['created', 'lost']);
    expect(broadcast).not.toHaveBeenCalled();
    // Nothing was relaunched.
    expect(await tmuxNames()).toEqual([]);
  });

  it('lost with a previous server (new server started after last activity) -> recovery_required', async () => {
    const session = await service.create(createReq());
    await killServer();
    await nextSecond();
    await keeper(); // a new server (e.g. after a Mac restart)
    const listing = await service.list();
    expect(listing.sessions[0]?.status).toBe('recovery_required');
    expect(listing.unlinked).toHaveLength(1);
  });

  it('tmux unavailable -> no status change, reconciled: false', async () => {
    const session = await service.create(createReq());
    await killServer();
    const spy = vi.spyOn(terminal, 'listSessions').mockRejectedValue(new TmuxNotFoundError('tmux missing'));
    const listing = await service.list();
    spy.mockRestore();
    expect(listing.reconciled).toBe(false);
    expect(listing.sessions[0]?.status).toBe('detached');
    expect(record(session.id).status).toBe('detached');
  });

  it('a record in error/process_exited whose tmux session exists becomes detached', async () => {
    const session = await service.create(createReq());
    db.sessions.update(session.id, { status: 'error' });
    expect((await service.list()).sessions[0]?.status).toBe('detached');
  });

  it('reconciliation is idempotent (no write, no broadcast when nothing changed)', async () => {
    await service.create(createReq());
    await service.list();
    const snapshot = JSON.stringify(db.sessions.list());
    broadcast.mockClear();
    await service.list();
    await service.reconcile();
    expect(JSON.stringify(db.sessions.list())).toBe(snapshot);
    expect(broadcast).not.toHaveBeenCalled();
  });
});

describe('unlinked sessions and adopt', () => {
  it('lists managed sessions without a record (never foreign ones) and adopts one without restarting it', async () => {
    const linked = await service.create(createReq());
    const sub = join(dir, 'sub');
    mkdirSync(sub);
    const orphan = await engine.createSession({ id: 'orphan', cwd: sub, ...SIZE, command: ['/bin/sh'] });
    await rawTmux(['new-session', '-d', '-s', 'personal', '-c', dir, '/bin/sh']);
    const pid = (await terminal.getSessionInfo(orphan)).panePid;

    const listing = await service.list();
    expect(listing.sessions.map((s) => s.id)).toEqual([linked.id]);
    expect(listing.unlinked.map((s) => s.name)).toEqual([orphan]);
    expect(listing.databaseAvailable).toBe(true);

    const adopted = await service.adopt({ sessionName: orphan, projectId, name: 'Adopted' });
    expect(adopted).toMatchObject({
      name: 'Adopted',
      tmuxSessionName: orphan,
      workingDirectory: sub,
      status: 'detached',
      startup: { mode: 'shell' },
    });
    expect((await terminal.getSessionInfo(orphan)).panePid).toBe(pid);
    expect(eventTypes(adopted.id)).toEqual(['adopted']);
    expect((await service.list()).unlinked).toEqual([]);
    // The foreign session was never touched.
    expect(await rawTmux(['has-session', '-t', '=personal'])).toBe('');

    await expectCode(service.adopt({ sessionName: orphan, projectId, name: 'Again' }), 'SESSION_ALREADY_LINKED');
    await expectCode(service.adopt({ sessionName: 'termhub_nope', projectId, name: 'X' }), 'SESSION_NOT_FOUND');
    await expectCode(service.adopt({ sessionName: 'personal', projectId, name: 'X' }), 'SESSION_NOT_MANAGED');
  });

  it('adopt: unknown project -> PROJECT_NOT_FOUND; missing pane folder -> project folder', async () => {
    const gone = join(dir, 'gone');
    mkdirSync(gone);
    const orphan = await engine.createSession({ id: 'orphan2', cwd: gone, ...SIZE, command: ['/bin/sh'] });
    await expectCode(service.adopt({ sessionName: orphan, projectId: crypto.randomUUID(), name: 'X' }), 'PROJECT_NOT_FOUND');
    rmSync(gone, { recursive: true });
    const adopted = await service.adopt({ sessionName: orphan, projectId, name: 'X' });
    expect(adopted.workingDirectory).toBe(projectDir);
  });

  it('killTmuxSession: unlinked -> killed + broadcast; linked -> record process_exited (stopped)', async () => {
    const orphan = await engine.createSession({ id: 'orphan3', cwd: dir, ...SIZE, command: ['/bin/sh'] });
    const session = await service.create(createReq());
    broadcast.mockClear();
    await service.killTmuxSession(orphan);
    expect(broadcast).toHaveBeenCalledWith({ sessionIds: [] });
    await service.killTmuxSession(session.tmuxSessionName);
    expect(record(session.id).status).toBe('process_exited');
    expect(eventTypes(session.id)).toEqual(['created', 'stopped']);
    expect(await tmuxNames()).toEqual([]);
  });
});

describe('unreadable records (Phase 8 review fix)', () => {
  /** Raw corruption through a second connection (CHECK constraints bypassed). */
  function corrupt(sql: string, ...params: unknown[]): void {
    const raw = new Database(join(dir, 'data', 'termhub.db'));
    try {
      raw.pragma('busy_timeout = 5000');
      raw.pragma('ignore_check_constraints = ON');
      raw.prepare(sql).run(...params);
    } finally {
      raw.close();
    }
  }

  function records(): UnreadableRecordsService {
    return new UnreadableRecordsService({ database: provider, sessions: service, logger });
  }

  it('adopt of a tmux name held by an unreadable row -> RECORD_UNREADABLE_CONFLICT; delete it -> adopt works, tmux untouched', async () => {
    const session = await service.create(createReq({ name: 'Secret name' }));
    const tmuxName = session.tmuxSessionName;
    const pid = (await terminal.getSessionInfo(tmuxName)).panePid;
    corrupt("UPDATE sessions SET status = 'zombie' WHERE id = ?", session.id);

    // Hidden from the listing, its live tmux session appears unlinked.
    const listing = await service.list();
    expect(listing.sessions).toEqual([]);
    expect(listing.unreadableRecords).toBe(1);
    expect(listing.unlinked.map((u) => u.name)).toEqual([tmuxName]);

    const message = await expectCode(
      service.adopt({ sessionName: tmuxName, projectId, name: 'X' }),
      'RECORD_UNREADABLE_CONFLICT',
    );
    expect(message).toBe('An unreadable record already uses this tmux session. Review unreadable records to remove it.');
    expect(message).not.toContain('Secret');

    expect(await records().list()).toEqual([
      {
        table: 'sessions',
        id: session.id,
        tmuxSessionName: tmuxName,
        path: projectDir,
        projectId,
        referencingSessions: 0,
      },
    ]);

    broadcast.mockClear();
    await expect(records().delete({ table: 'sessions', id: session.id, confirm: true })).resolves.toEqual({ deleted: true });
    expect(broadcast).toHaveBeenCalledWith({ sessionIds: [session.id] });
    expect(await records().list()).toEqual([]);
    // tmux was never touched: same pane process.
    expect((await terminal.getSessionInfo(tmuxName)).panePid).toBe(pid);

    const adopted = await service.adopt({ sessionName: tmuxName, projectId, name: 'Adopted' });
    expect(adopted).toMatchObject({ tmuxSessionName: tmuxName, name: 'Adopted' });
    expect((await terminal.getSessionInfo(tmuxName)).panePid).toBe(pid);
    expect((await service.list()).unreadableRecords).toBe(0);
  });

  it('delete: readable or unknown -> RECORD_NOT_UNREADABLE (nothing deleted, no broadcast)', async () => {
    const session = await service.create(createReq());
    broadcast.mockClear();
    await expectCode(records().delete({ table: 'sessions', id: session.id, confirm: true }), 'RECORD_NOT_UNREADABLE');
    await expectCode(records().delete({ table: 'sessions', id: 'missing', confirm: true }), 'RECORD_NOT_UNREADABLE');
    await expectCode(records().delete({ table: 'projects', id: projectId, confirm: true }), 'RECORD_NOT_UNREADABLE');
    expect(db.sessions.getById(session.id)).not.toBeNull();
    expect(db.projects.get(projectId)).toBeDefined();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('unreadable project: listed with its referencing sessions; refused while referenced, then deleted', async () => {
    const session = await service.create(createReq());
    await service.stop(session.id);
    corrupt('UPDATE projects SET is_favorite = 7 WHERE id = ?', projectId);

    expect(await records().list()).toEqual([
      { table: 'projects', id: projectId, tmuxSessionName: null, path: projectDir, projectId: null, referencingSessions: 1 },
    ]);
    const message = await expectCode(
      records().delete({ table: 'projects', id: projectId, confirm: true }),
      'PROJECT_HAS_SESSIONS',
    );
    expect(message).toContain('1 session record');

    // The readable session is removed through the normal delete, then the project goes.
    await service.delete(session.id);
    broadcast.mockClear();
    await expect(records().delete({ table: 'projects', id: projectId, confirm: true })).resolves.toEqual({ deleted: true });
    expect(broadcast).toHaveBeenCalledWith({ sessionIds: [] });
    expect(await records().list()).toEqual([]);
    // The folder on disk is untouched.
    expect(existsSync(projectDir)).toBe(true);
  });

  it('database unavailable -> DATABASE_UNAVAILABLE', async () => {
    provider.database = null;
    await expectCode(records().list(), 'DATABASE_UNAVAILABLE');
    await expectCode(records().delete({ table: 'sessions', id: 'x', confirm: true }), 'DATABASE_UNAVAILABLE');
  });
});

describe('rename / stop / restart / delete', () => {
  it('rename updates the name and records an event', async () => {
    const session = await service.create(createReq());
    expect((await service.rename(session.id, 'Renamed')).name).toBe('Renamed');
    expect(eventTypes(session.id)).toEqual(['created', 'renamed']);
    await expectCode(service.rename(crypto.randomUUID(), 'x'), 'SESSION_RECORD_NOT_FOUND');
  });

  it('stop kills the tmux session (attached client exits), keeps metadata; idempotent', async () => {
    const session = await service.create(createReq());
    const owner = makeOwner();
    await terminal.attach(owner, { sessionName: session.tmuxSessionName, ...SIZE });
    await service.idle();
    const stopped = await service.stop(session.id);
    expect(stopped.status).toBe('process_exited');
    expect(await tmuxNames()).toEqual([]);
    await waitFor(
      () => owner.send.mock.calls.some(([channel]) => channel === 'terminal:exited'),
      'client exit event',
    );
    await service.idle();
    expect(eventTypes(session.id)).toEqual(['created', 'stopped']);
    expect((await service.stop(session.id)).status).toBe('process_exited');
    expect(eventTypes(session.id)).toEqual(['created', 'stopped']);
    await expectCode(service.stop(crypto.randomUUID()), 'SESSION_RECORD_NOT_FOUND');
  });

  it('restart: refused while live; new tmux name; command typed only when asked', async () => {
    const marker = join(dir, 'marker.txt');
    const session = await service.create(createReq({ startup: { mode: 'command', command: `echo ran >> ${marker}` } }));
    await waitFor(() => markerLines(marker) === 1, 'first run');
    await expectCode(service.restart({ id: session.id, runStartupCommand: true, ...SIZE }), 'SESSION_IS_LIVE');

    await service.stop(session.id);
    const plain = await service.restart({ id: session.id, runStartupCommand: false, ...SIZE });
    expect(plain.status).toBe('detached');
    expect(plain.tmuxSessionName).not.toBe(session.tmuxSessionName);
    expect(await tmuxNames()).toEqual([plain.tmuxSessionName]);
    await new Promise((r) => setTimeout(r, 400));
    expect(markerLines(marker)).toBe(1);
    expect(db.sessions.listEvents(session.id)[0]?.payload).toEqual({ ranStartupCommand: false });

    await service.stop(session.id);
    const withCommand = await service.restart({ id: session.id, runStartupCommand: true, ...SIZE });
    await waitFor(() => markerLines(marker) === 2, 'second run');
    expect(db.sessions.listEvents(session.id)[0]?.payload).toEqual({ ranStartupCommand: true });
    expect(eventTypes(session.id)).toEqual(['created', 'stopped', 'restarted', 'stopped', 'restarted']);
    expect(withCommand.id).toBe(session.id);
  });

  it('restart after loss (recovery_required) works and never auto-runs the command', async () => {
    const marker = join(dir, 'marker.txt');
    const session = await service.create(createReq({ startup: { mode: 'command', command: `echo ran >> ${marker}` } }));
    await waitFor(() => markerLines(marker) === 1, 'first run');
    await killServer();
    await service.reconcile();
    expect(record(session.id).status).toBe('recovery_required');
    const restarted = await service.restart({ id: session.id, runStartupCommand: false, ...SIZE });
    expect(restarted.status).toBe('detached');
    await new Promise((r) => setTimeout(r, 400));
    expect(markerLines(marker)).toBe(1);
  });

  it('restart: missing working directory -> WORKING_DIRECTORY_INVALID, record unchanged', async () => {
    const other = join(dir, 'other');
    mkdirSync(other);
    const session = await service.create(createReq({ workingDirectory: other }));
    await service.stop(session.id);
    rmSync(other, { recursive: true });
    const before = record(session.id);
    await expectCode(service.restart({ id: session.id, runStartupCommand: false, ...SIZE }), 'WORKING_DIRECTORY_INVALID');
    expect(record(session.id)).toEqual(before);
  });

  it('restart: tmux failure -> status error + event error', async () => {
    const session = await service.create(createReq());
    await service.stop(session.id);
    const spy = vi.spyOn(terminal, 'createTmuxSession').mockRejectedValueOnce(new Error('tmux exploded'));
    await expectCode(service.restart({ id: session.id, runStartupCommand: false, ...SIZE }), 'INTERNAL_ERROR');
    spy.mockRestore();
    expect(record(session.id).status).toBe('error');
    expect(eventTypes(session.id).at(-1)).toBe('error');
    // Recoverable by an explicit restart.
    expect((await service.restart({ id: session.id, runStartupCommand: false, ...SIZE })).status).toBe('detached');
  });

  it('restart failure log carries no path nor tmux argv (Phase 9, L3)', async () => {
    const session = await service.create(createReq());
    await service.stop(session.id);
    // What Node's execFile reports for a killed/timed-out tmux, and an engine cwd error.
    const argvError = Object.assign(
      new Error(`Command failed: /opt/homebrew/bin/tmux -L sock new-session -d -c ${projectDir} -- /bin/zsh -l`),
      { code: 1 },
    );
    const spy = vi
      .spyOn(terminal, 'createTmuxSession')
      .mockRejectedValueOnce(argvError)
      .mockRejectedValueOnce(new Error(`ENOENT: no such file or directory, open '${projectDir}/x'`));
    await expectCode(service.restart({ id: session.id, runStartupCommand: false, ...SIZE }), 'INTERNAL_ERROR');
    await expectCode(service.restart({ id: session.id, runStartupCommand: false, ...SIZE }), 'INTERNAL_ERROR');
    spy.mockRestore();
    const logged = vi.mocked(logger.warn).mock.calls.filter(([message]) => message === 'session restart failed');
    expect(logged).toHaveLength(2);
    const text = JSON.stringify(logged);
    expect(text).not.toContain('/');
    expect(text).not.toContain('new-session');
    expect(text).toContain('Command failed');
    expect(text).toContain('<path>');
  });

  it('unreadable startup config -> shell; restart never types anything', async () => {
    const session = await service.create(createReq());
    await service.stop(session.id);
    db.sessions.update(session.id, { startupConfig: { version: 99, mode: 'command', command: 'rm -rf ~' } });
    const typeSpy = vi.spyOn(terminal, 'typeText');
    const listing = await service.list();
    expect(listing.sessions[0]?.startup).toEqual({ mode: 'shell' });
    await service.restart({ id: session.id, runStartupCommand: true, ...SIZE });
    expect(typeSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('rm -rf');
  });

  it('delete: refused while live (reconciled first), metadata only, then gone', async () => {
    const session = await service.create(createReq());
    await expectCode(service.delete(session.id), 'SESSION_IS_LIVE');
    expect(await tmuxNames()).toEqual([session.tmuxSessionName]);

    // Ended outside TermHub: the stale "detached" status is reconciled first.
    await keeper();
    await rawTmux(['kill-session', '-t', `=${session.tmuxSessionName}`]);
    await service.delete(session.id);
    expect(db.sessions.getById(session.id)).toBeNull();
    await expectCode(service.delete(session.id), 'SESSION_RECORD_NOT_FOUND');
  });
});

describe('listByProject / project delete / workspace', () => {
  it('listByProject reconciles and returns TermHubSession objects', async () => {
    const session = await service.create(createReq());
    await killServer();
    const list = await service.listByProject(projectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: session.id, status: 'recovery_required', startup: { mode: 'shell' } });
    await expectCode(service.listByProject(crypto.randomUUID()), 'PROJECT_NOT_FOUND');
  });

  it('project delete after reconciliation sees real live counts', async () => {
    const projects = new ProjectService({ database: provider });
    const session = await service.create(createReq());
    await expectCode(service.withReconciled(() => projects.delete({ id: projectId, confirm: true })), 'PROJECT_HAS_LIVE_SESSIONS');
    await killServer();
    // Stale "detached" in the DB, but reconciliation shows it is not live any more.
    await expectCode(service.withReconciled(() => projects.delete({ id: projectId, confirm: true })), 'PROJECT_HAS_SESSIONS');
    const result = await service.withReconciled(() => projects.delete({ id: projectId, confirm: true, confirmDeleteSessionMetadata: true }));
    expect(result.deletedSessionMetadata).toBe(1);
    expect(db.sessions.getById(session.id)).toBeNull();
  });

  it('workspace.selectSession validates the session and persists it', async () => {
    const workspace = new WorkspaceService({ database: provider });
    const session = await service.create(createReq());
    expect(workspace.selectSession(session.id)).toEqual({ selectedProjectId: null, activeSessionId: session.id, layout: null });
    expect(workspace.get().activeSessionId).toBe(session.id);
    await expectCode(Promise.resolve().then(() => workspace.selectSession(crypto.randomUUID())), 'SESSION_RECORD_NOT_FOUND');
    await service.stop(session.id);
    await service.delete(session.id);
    expect(workspace.get().activeSessionId).toBeNull();
    expect(workspace.selectSession(null).activeSessionId).toBeNull();
  });
});

describe('database unavailable', () => {
  it('list still answers (every managed session unlinked); mutations -> DATABASE_UNAVAILABLE; kill still works', async () => {
    const session = await service.create(createReq());
    provider.database = null;
    const listing = await service.list();
    expect(listing).toEqual({
      sessions: [],
      unlinked: [expect.objectContaining({ name: session.tmuxSessionName })],
      reconciled: true,
      databaseAvailable: false,
      unreadableRecords: 0,
    });
    const id = session.id;
    await expectCode(service.create(createReq()), 'DATABASE_UNAVAILABLE');
    await expectCode(service.rename(id, 'x'), 'DATABASE_UNAVAILABLE');
    await expectCode(service.stop(id), 'DATABASE_UNAVAILABLE');
    await expectCode(service.restart({ id, runStartupCommand: false, ...SIZE }), 'DATABASE_UNAVAILABLE');
    await expectCode(service.delete(id), 'DATABASE_UNAVAILABLE');
    await expectCode(service.adopt({ sessionName: session.tmuxSessionName, projectId, name: 'x' }), 'DATABASE_UNAVAILABLE');
    await expectCode(service.listByProject(projectId), 'DATABASE_UNAVAILABLE');
    expect(await tmuxNames()).toEqual([session.tmuxSessionName]);

    // Terminal attach keeps working and status updates are skipped.
    const owner = makeOwner();
    const { clientId } = await terminal.attach(owner, { sessionName: session.tmuxSessionName, ...SIZE });
    await terminal.detach(owner, clientId);
    await service.idle();
    await service.killTmuxSession(session.tmuxSessionName);
    expect(await tmuxNames()).toEqual([]);
    provider.database = db;
  });

  it('queue keeps working after a failed operation', async () => {
    await expectCode(service.rename(crypto.randomUUID(), 'x'), 'SESSION_RECORD_NOT_FOUND');
    const session = await service.create(createReq());
    expect(session.status).toBe('detached');
  });
});
