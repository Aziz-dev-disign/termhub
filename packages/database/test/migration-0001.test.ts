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

/** Copy of the real migrations folder truncated to 0000_initial (what a Phase 1 build shipped). */
function migrationsAt0000(): string {
  const folder = path.join(makeTmpDir(), 'drizzle');
  fs.cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalPath = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as { entries: Array<{ tag: string }> };
  journal.entries = journal.entries.filter((e) => e.tag === '0000_initial');
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  for (const name of fs.readdirSync(folder)) {
    if (name.endsWith('.sql') && name !== '0000_initial.sql') fs.rmSync(path.join(folder, name));
  }
  return folder;
}

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
}

function projectColumns(raw: Database.Database): ColumnInfo[] {
  return raw.prepare("SELECT name, type, \"notnull\", dflt_value FROM pragma_table_info('projects')").all() as ColumnInfo[];
}

function schemaEntries(raw: Database.Database): Array<{ name: string; rootpage: number; sql: string | null }> {
  return raw
    .prepare("SELECT name, rootpage, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'projects' ORDER BY name")
    .all() as Array<{ name: string; rootpage: number; sql: string | null }>;
}

describe('migration 0001_project_favorites', () => {
  it('ships as a plain ADD COLUMN (no table rebuild)', () => {
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_FOLDER, '0001_project_favorites.sql'), 'utf8');
    expect(sqlText.trim()).toBe('ALTER TABLE `projects` ADD `is_favorite` integer DEFAULT false NOT NULL;');
  });

  it('applies on a fresh database', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const db = openTestDb(file, migrationsUpTo('0001_project_favorites'));
    expect(db.info()).toMatchObject({ appliedMigrations: 2, latestMigration: '0001_project_favorites' });
    const col = projectColumns(openRaw(file)).find((c) => c.name === 'is_favorite');
    expect(col).toEqual({ name: 'is_favorite', type: 'INTEGER', notnull: 1, dflt_value: 'false' });
  });

  it('upgrades an existing 0000 database with data without rebuilding or cascading anything', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const old = openDatabase({ filePath: file, migrationsFolder: migrationsAt0000() });
    expect(old.info()).toMatchObject({ appliedMigrations: 1, latestMigration: '0000_initial' });
    old.close();

    const before = openRaw(file);
    insertProject(before, 'p1');
    insertProject(before, 'p2');
    before.prepare('UPDATE projects SET color = ?, icon = ?, sort_order = 7 WHERE id = ?').run('#FF0000', 'rocket', 'p2');
    insertSession(before, 's1', 'p1');
    insertSession(before, 's2', 'p2', { status: 'detached' });
    before.prepare("INSERT INTO session_events (id, session_id, event_type, created_at) VALUES ('e1', 's1', 'created', 1)").run();
    before.prepare("INSERT INTO agent_sessions (id, session_id, provider) VALUES ('a1', 's1', 'claude')").run();
    before.prepare("INSERT INTO terminal_views (id, session_id) VALUES ('v1', 's2')").run();
    before
      .prepare("INSERT INTO workspace_state (id, selected_project_id, active_session_id, updated_at) VALUES (1, 'p2', 's2', 1)")
      .run();
    const projectsBefore = before.prepare('SELECT * FROM projects ORDER BY id').all();
    const projectsRootBefore = before.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'projects'").pluck().get();
    const otherSchemaBefore = schemaEntries(before);
    const sessionsBefore = before.prepare('SELECT * FROM sessions ORDER BY id').all();
    before.close();

    // Stops at 0001: later migrations are tested on their own.
    const db = openTestDb(file, migrationsUpTo('0001_project_favorites'));
    expect(db.info()).toMatchObject({ appliedMigrations: 2, latestMigration: '0001_project_favorites' });

    const raw = openRaw(file);
    // Rows preserved, new column defaulted to 0.
    const projectsAfter = raw.prepare('SELECT * FROM projects ORDER BY id').all() as Array<Record<string, unknown>>;
    expect(projectsAfter).toEqual(
      (projectsBefore as Array<Record<string, unknown>>).map((row) => ({ ...row, is_favorite: 0 })),
    );
    // Same b-tree root page: the table was altered in place, not rebuilt.
    expect(raw.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'projects'").pluck().get()).toBe(
      projectsRootBefore,
    );
    expect(schemaEntries(raw)).toEqual(otherSchemaBefore);
    // Nothing cascaded / was set null.
    expect(raw.prepare('SELECT * FROM sessions ORDER BY id').all()).toEqual(sessionsBefore);
    expect(count(raw, 'session_events')).toBe(1);
    expect(count(raw, 'agent_sessions')).toBe(1);
    expect(count(raw, 'terminal_views')).toBe(1);
    expect(db.workspaceState.get()).toMatchObject({ selectedProjectId: 'p2', activeSessionId: 's2' });
    expect(raw.pragma('foreign_key_check')).toEqual([]);

    // The repository sees the upgraded rows.
    expect(db.projects.get('p2')).toMatchObject({ color: '#FF0000', icon: 'rocket', sortOrder: 7, isFavorite: false });
  });
});
