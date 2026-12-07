/**
 * Phase 8 — `system:recover-database` end to end in Main: real DatabaseService
 * (temp userData, real migrations), real SessionService and a real tmux
 * engine on a UNIQUE test socket (never the `termhub` socket).
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '@termhub/database';
import { InvokeChannel, type SessionsChangedEvent } from '@termhub/shared';
import { buildTmuxConfig, createTerminalEngine, resolveTmuxPath, type TerminalEngine } from '@termhub/terminal-engine';
import { createIpcRegistrar, type IpcMainLike } from '../ipc/ipc-helper';
import type { MainIpcRegistrar } from '../ipc/index';
import { registerSystemHandlers } from '../ipc/system';
import type { Logger } from '../logger';
import type { AppContext } from './app-context';
import { DatabaseRecovery } from './database-recovery';
import { DatabaseService } from './database-service';
import { SessionService } from './session-service';
import { TerminalService } from './terminal-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

let tmuxPath: string;
let socket: string;
let dir: string;
let filePath: string;
let engine: TerminalEngine;
let terminal: TerminalService;
let database: DatabaseService;
let sessions: SessionService;
let recovery: DatabaseRecovery;
let broadcast: ReturnType<typeof vi.fn<(event: SessionsChangedEvent) => void>>;
let logger: Logger;

function rawTmux(args: readonly string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.TMUX;
  delete env.TMUX_PANE;
  return new Promise((resolvePromise, reject) => {
    execFile(tmuxPath, ['-L', socket, ...args], { env, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(new Error(`tmux ${args[0]}: ${stderr || error.message}`));
      else resolvePromise(stdout);
    });
  });
}

function socketPath(): string {
  const base = realpathSync.native(process.env['TMUX_TMPDIR'] ?? '/tmp');
  return join(base, `tmux-${process.getuid?.() ?? 0}`, socket);
}

type Listener = (event: unknown, ...args: unknown[]) => unknown;
type Result = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

/** The real system handlers on a fake ipcMain. */
function ipcInvoker(trusted = true): (payload?: unknown) => Promise<Result> {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  registerSystemHandlers(ipc as unknown as MainIpcRegistrar, { recovery } as unknown as AppContext);
  return (payload) => handlers.get(InvokeChannel.SystemRecoverDatabase)!({ sender: { id: 1 } }, payload) as Promise<Result>;
}

function backups(): string[] {
  return readdirSync(join(dir, 'data')).filter((name) => name.includes('.corrupt-'));
}

beforeEach(async () => {
  tmuxPath ??= await resolveTmuxPath();
  socket = `termhub-test-${process.pid}-${randomBytes(4).toString('hex')}`;
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'termhub-recovery-')));
  filePath = join(dir, 'data', 'termhub.db');
  const configFile = join(dir, 'tmux.conf');
  writeFileSync(configFile, buildTmuxConfig());
  engine = createTerminalEngine({ tmuxPath, socketName: socket, configFile });
  terminal = new TerminalService({ createEngine: () => engine, sessionCommand: ['/bin/sh'] });
  logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  broadcast = vi.fn<(event: SessionsChangedEvent) => void>();
  database = new DatabaseService({ filePath, migrationsFolder: MIGRATIONS, openDatabase, logger });
  sessions = new SessionService({ database, terminal, broadcast, logger });
  recovery = new DatabaseRecovery({ database, sessions, logger });
});

afterEach(async () => {
  sessions.dispose();
  await terminal.detachAll();
  await rawTmux(['kill-server']).catch(() => undefined);
  if (socket.startsWith('termhub-test-')) rmSync(socketPath(), { force: true });
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A garbage database plus one live managed tmux session (created while the DB was healthy). */
async function corruptWithLiveSession(): Promise<{ garbage: Buffer; tmuxName: string }> {
  // Healthy first: a real session, then the file is replaced by garbage (app closed).
  database.open();
  const project = database.database!.projects.create({ id: 'p1', name: 'P', path: dir });
  const tmuxName = await terminal.createTmuxSession({ id: 'x1', cwd: project.path, cols: 80, rows: 24 });
  database.close();
  const garbage = Buffer.from('definitely not sqlite '.repeat(400));
  rmSync(`${filePath}-wal`, { force: true });
  rmSync(`${filePath}-shm`, { force: true });
  writeFileSync(filePath, garbage);
  expect(database.open()).toMatchObject({ status: 'error', recoverable: true });
  return { garbage, tmuxName };
}

describe('system:recover-database (Phase 8)', () => {
  it('sets the garbage file aside, starts a new database, never touches tmux; live session appears unlinked', async () => {
    const { garbage, tmuxName } = await corruptWithLiveSession();
    const invoke = ipcInvoker();

    const result = await invoke({ confirm: true });
    expect(result.ok).toBe(true);
    const data = result.data as { backupPath: string; database: { status: string } };
    expect(data.database.status).toBe('ready');
    expect(data.backupPath.startsWith(`${filePath}.corrupt-`)).toBe(true);
    expect(data.backupPath).not.toContain(':');
    expect(readFileSync(data.backupPath).equals(garbage)).toBe(true);
    expect(backups()).toHaveLength(1);

    // tmux untouched; the session is unlinked and adoptable.
    expect((await terminal.listSessions()).map((s) => s.name)).toEqual([tmuxName]);
    const listing = await sessions.list();
    expect(listing).toMatchObject({ databaseAvailable: true, sessions: [], unreadableRecords: 0 });
    expect(listing.unlinked.map((s) => s.name)).toEqual([tmuxName]);
    expect(broadcast).toHaveBeenCalled();

    // Adoptable in the new database.
    database.database!.projects.create({ id: 'p2', name: 'P2', path: dir });
    const adopted = await sessions.adopt({ sessionName: tmuxName, projectId: 'p2', name: 'Recovered' });
    expect(adopted.tmuxSessionName).toBe(tmuxName);
  });

  it('double click: concurrent calls share ONE recovery; a later call is refused (DATABASE_NOT_RECOVERABLE)', async () => {
    await corruptWithLiveSession();
    const invoke = ipcInvoker();
    const [a, b] = await Promise.all([invoke({ confirm: true }), invoke({ confirm: true })]);
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);
    expect(backups()).toHaveLength(1);

    const again = await invoke({ confirm: true });
    expect(again).toMatchObject({ ok: false, error: { code: 'DATABASE_NOT_RECOVERABLE' } });
    expect(backups()).toHaveLength(1);
  });

  it('refused when the database is healthy; nothing renamed', async () => {
    database.open();
    const result = await ipcInvoker()({ confirm: true });
    expect(result).toMatchObject({ ok: false, error: { code: 'DATABASE_NOT_RECOVERABLE' } });
    expect(backups()).toHaveLength(0);
    expect(database.status().status).toBe('ready');
  });

  it('requires { confirm: true } exactly and a trusted sender', async () => {
    await corruptWithLiveSession();
    for (const bad of [undefined, {}, { confirm: false }, { confirm: true, path: '/tmp/x' }]) {
      expect(await ipcInvoker()(bad)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    }
    expect(await ipcInvoker(false)({ confirm: true })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    expect(backups()).toHaveLength(0);
    expect(database.status()).toMatchObject({ status: 'error', recoverable: true });
  });
});
