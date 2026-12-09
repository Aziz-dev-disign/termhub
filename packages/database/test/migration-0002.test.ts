import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src';
import {
  MIGRATIONS_FOLDER,
  count,
  insertProject,
  insertSession,
  makeTmpDir,
  migrationsUpTo,
  openRaw,
  openTestDb,
} from './helpers';

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
}

function column(raw: Database.Database, table: string, name: string): ColumnInfo | undefined {
  return (
    raw.prepare(`SELECT name, type, "notnull", dflt_value FROM pragma_table_info('${table}')`).all() as ColumnInfo[]
  ).find((c) => c.name === name);
}

function rootPage(raw: Database.Database, table: string): unknown {
  return raw.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').pluck().get(table);
}

const EXPECTED_COLUMN: ColumnInfo = { name: 'appearance_overrides', type: 'TEXT', notnull: 0, dflt_value: null };

describe('migration 0002_appearance_overrides', () => {
  it('ships as two plain ADD COLUMN statements (no table rebuild)', () => {
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_FOLDER, '0002_appearance_overrides.sql'), 'utf8');
    expect(sqlText.split('--> statement-breakpoint').map((s) => s.trim())).toEqual([
      'ALTER TABLE `projects` ADD `appearance_overrides` text;',
      'ALTER TABLE `sessions` ADD `appearance_overrides` text;',
    ]);
  });

  it('applies on a fresh database (nullable TEXT on projects and sessions)', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const db = openTestDb(file);
    expect(db.info()).toMatchObject({ appliedMigrations: 3, latestMigration: '0002_appearance_overrides' });
    const raw = openRaw(file);
    expect(column(raw, 'projects', 'appearance_overrides')).toEqual(EXPECTED_COLUMN);
    expect(column(raw, 'sessions', 'appearance_overrides')).toEqual(EXPECTED_COLUMN);
  });

  it('upgrades an existing 0001 database with data in place, nothing cascaded', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    openDatabase({ filePath: file, migrationsFolder: migrationsUpTo('0001_project_favorites') }).close();

    const before = openRaw(file);
    insertProject(before, 'p1');
    insertProject(before, 'p2');
    before.prepare('UPDATE projects SET is_favorite = 1, sort_order = 4 WHERE id = ?').run('p2');
    insertSession(before, 's1', 'p1');
    insertSession(before, 's2', 'p2', { status: 'detached' });
    before.prepare("INSERT INTO session_events (id, session_id, event_type, created_at) VALUES ('e1', 's1', 'created', 1)").run();
    before.prepare("INSERT INTO agent_sessions (id, session_id, provider) VALUES ('a1', 's1', 'claude')").run();
    before.prepare("INSERT INTO terminal_views (id, session_id) VALUES ('v1', 's2')").run();
    before
      .prepare("INSERT INTO workspace_state (id, selected_project_id, active_session_id, updated_at) VALUES (1, 'p2', 's2', 1)")
      .run();
    const projectsBefore = before.prepare('SELECT * FROM projects ORDER BY id').all() as Array<Record<string, unknown>>;
    const sessionsBefore = before.prepare('SELECT * FROM sessions ORDER BY id').all() as Array<Record<string, unknown>>;
    const roots = { projects: rootPage(before, 'projects'), sessions: rootPage(before, 'sessions') };
    before.close();

    const db = openTestDb(file);
    expect(db.info()).toMatchObject({ appliedMigrations: 3, latestMigration: '0002_appearance_overrides' });

    const raw = openRaw(file);
    expect(raw.prepare('SELECT * FROM projects ORDER BY id').all()).toEqual(
      projectsBefore.map((row) => ({ ...row, appearance_overrides: null })),
    );
    expect(raw.prepare('SELECT * FROM sessions ORDER BY id').all()).toEqual(
      sessionsBefore.map((row) => ({ ...row, appearance_overrides: null })),
    );
    expect(rootPage(raw, 'projects')).toBe(roots.projects);
    expect(rootPage(raw, 'sessions')).toBe(roots.sessions);
    expect(count(raw, 'session_events')).toBe(1);
    expect(count(raw, 'agent_sessions')).toBe(1);
    expect(count(raw, 'terminal_views')).toBe(1);
    expect(raw.pragma('foreign_key_check')).toEqual([]);
    expect(db.workspaceState.get()).toMatchObject({ selectedProjectId: 'p2', activeSessionId: 's2' });
    expect(db.projects.get('p2')).toMatchObject({ isFavorite: true, sortOrder: 4 });
    expect(db.appearanceOverrides.list('project')).toEqual([]);
    expect(db.appearanceOverrides.list('session')).toEqual([]);
  });
});
