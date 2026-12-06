import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type TermHubDatabase } from '@termhub/database';
import { WorkspaceLayoutSchema, type WorkspaceLayout } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { ProjectService } from './project-service';
import { pruneDanglingSessions, WorkspaceService } from './workspace-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');
const GHOST = '3b241101-e2bb-4255-8caf-4136c566a962';

let dir: string;
let db: TermHubDatabase;
let raw: Database.Database;
let provider: { database: TermHubDatabase | null };
let logger: Logger;
let warn: ReturnType<typeof vi.fn<Logger['warn']>>;
let workspace: WorkspaceService;
let projectId: string;

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'termhub-workspace-')));
  mkdirSync(join(dir, 'code'));
  const dbFile = join(dir, 'data', 'termhub.db');
  db = openDatabase({ filePath: dbFile, migrationsFolder: MIGRATIONS });
  raw = new Database(dbFile);
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');
  provider = { database: db };
  warn = vi.fn<Logger['warn']>();
  logger = { info: vi.fn(), warn, error: vi.fn() };
  workspace = new WorkspaceService({ database: provider, logger });
  projectId = (await new ProjectService({ database: provider }).create({ path: join(dir, 'code') })).id;
});

afterEach(() => {
  raw.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

let seq = 0;
function insertSession(): string {
  seq += 1;
  const id = crypto.randomUUID();
  const now = Date.now();
  raw
    .prepare(
      `INSERT INTO sessions (id, project_id, name, agent_type, working_directory, tmux_session_name, status,
         startup_config, created_at, updated_at, last_active_at)
       VALUES (?, ?, ?, 'shell', ?, ?, 'detached', NULL, ?, ?, NULL)`,
    )
    .run(id, projectId, `S${seq}`, join(dir, 'code'), `termhub_ws${seq}`, now, now);
  return id;
}

function layoutWith(a: string, b: string): WorkspaceLayout {
  return {
    version: 1,
    activeTabId: 't2',
    tabs: [
      { id: 't1', activePaneId: 'p1', root: { type: 'pane', paneId: 'p1', target: { kind: 'unlinked', tmuxName: 'termhub_x' } } },
      {
        id: 't2',
        activePaneId: 'p3',
        root: {
          type: 'split',
          direction: 'row',
          ratio: 0.4,
          first: { type: 'pane', paneId: 'p2', target: { kind: 'session', sessionId: a } },
          second: {
            type: 'split',
            direction: 'column',
            ratio: 0.6,
            first: { type: 'pane', paneId: 'p3', target: { kind: 'session', sessionId: b } },
            second: { type: 'pane', paneId: 'p4', target: { kind: 'empty' } },
          },
        },
      },
    ],
  };
}

function storeRaw(json: string): void {
  db.workspaceState.update({ layoutConfig: null }); // ensures the singleton row exists
  expect(raw.prepare('UPDATE workspace_state SET layout_config = ?').run(json).changes).toBe(1);
}

describe('WorkspaceService layout', () => {
  it('is null when never saved', () => {
    expect(workspace.get().layout).toBeNull();
  });

  it('round-trips a valid layout across a reopen', () => {
    const layout = layoutWith(insertSession(), insertSession());
    workspace.saveLayout(layout);
    expect(workspace.get().layout).toEqual(layout);

    db.close();
    db = openDatabase({ filePath: join(dir, 'data', 'termhub.db'), migrationsFolder: MIGRATIONS });
    provider.database = db;
    expect(workspace.get().layout).toEqual(layout);
    // The selection fields are untouched by saveLayout.
    expect(workspace.get()).toMatchObject({ selectedProjectId: null, activeSessionId: null });
  });

  it('replaces a deleted session by an empty pane (not persisted)', () => {
    const kept = insertSession();
    const gone = insertSession();
    workspace.saveLayout(layoutWith(kept, gone));
    raw.prepare('DELETE FROM sessions WHERE id = ?').run(gone);

    const layout = workspace.get().layout;
    expect(layout).toEqual(pruneDanglingSessions(layoutWith(kept, gone), (id) => id === kept));
    expect(WorkspaceLayoutSchema.safeParse(layout).success).toBe(true);
    expect(JSON.stringify(layout)).not.toContain(gone);
    // Read-only: the stored JSON still holds the original target.
    expect(JSON.stringify(db.workspaceState.get().layoutConfig)).toContain(gone);
  });

  it.each([
    ['not an object', '"hello"'],
    ['wrong version', JSON.stringify({ ...layoutWith(GHOST, 'x'), version: 99 })],
    ['duplicate session', JSON.stringify(layoutWith(GHOST, GHOST))],
    ['broken tree', JSON.stringify({ version: 1, activeTabId: 't', tabs: [{ id: 't', activePaneId: 'p', root: { type: 'split' } }] })],
  ])('invalid stored JSON (%s) -> null, warning without content', (_label, json) => {
    storeRaw(json);
    expect(workspace.get().layout).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(GHOST);
    expect(logged).not.toContain('termhub_x');
    expect(logged).not.toContain('hello');
  });

  it('stored text that is not JSON -> layout null, rest of the snapshot intact, other writes still work, no content logged', () => {
    const SECRET = 'SECRET_NOT_JSON_' + GHOST;
    storeRaw(`{"version":1,"tabs":[XX ${SECRET}`);
    const projectsBefore = workspace.get();
    expect(projectsBefore.layout).toBeNull();
    expect(db.workspaceState.get()).toMatchObject({ layoutConfig: null, layoutConfigUnreadable: true });
    // Unrelated writes (returning the row) must not throw either.
    expect(() => workspace.selectProject(null)).not.toThrow();
    expect(() => workspace.selectSession(null)).not.toThrow();
    const logged = JSON.stringify(warn.mock.calls);
    expect(warn).toHaveBeenCalled();
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain('XX');
    // A new save replaces the unreadable value.
    workspace.saveLayout({ version: 1, tabs: [], activeTabId: null });
    expect(db.workspaceState.get()).toMatchObject({ layoutConfigUnreadable: false });
    expect(workspace.get().layout).toEqual({ version: 1, tabs: [], activeTabId: null });
  });

  it('refuses to store an invalid layout (defence in depth)', () => {
    const before = db.workspaceState.get().layoutConfig;
    let error: unknown;
    try {
      workspace.saveLayout({ ...layoutWith(GHOST, GHOST) });
    } catch (err) {
      error = err;
    }
    expect(toIpcFailure(error)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(db.workspaceState.get().layoutConfig).toEqual(before);
  });

  it('DB unavailable -> DATABASE_UNAVAILABLE', () => {
    provider.database = null;
    expect(() => workspace.saveLayout(layoutWith(GHOST, 'y'))).toThrow(expect.objectContaining({ name: 'DatabaseUnavailableError' }));
    provider.database = db;
  });
});

describe('pruneDanglingSessions', () => {
  it('only touches session targets that no longer exist, without mutating its input', () => {
    const input = layoutWith('a', 'b');
    const snapshot = structuredClone(input);
    const out = pruneDanglingSessions(input, (id) => id === 'b');
    expect(input).toEqual(snapshot);
    const tab = out.tabs[1]!;
    expect(tab.root).toMatchObject({
      ratio: 0.4,
      first: { paneId: 'p2', target: { kind: 'empty' } },
      second: { first: { paneId: 'p3', target: { kind: 'session', sessionId: 'b' } }, second: { target: { kind: 'empty' } } },
    });
    expect(out.tabs[0]!.root).toEqual(input.tabs[0]!.root);
    expect(out.activeTabId).toBe('t2');
    expect(tab.activePaneId).toBe('p3');
  });

  it('keeps an empty layout as is', () => {
    expect(pruneDanglingSessions({ version: 1, tabs: [], activeTabId: null }, () => false)).toEqual({
      version: 1,
      tabs: [],
      activeTabId: null,
    });
  });
});
