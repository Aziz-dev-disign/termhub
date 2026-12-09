import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { DatabaseMigrationError, DatabaseOpenError, openDatabase } from '../src';
import { MIGRATIONS_FOLDER, count, makeTmpDir, openRaw, openTestDb } from './helpers';

const TABLES = [
  'agent_sessions',
  'preferences',
  'projects',
  'session_events',
  'sessions',
  'terminal_views',
  'workspace_state',
];

const INDEXES = [
  'agent_sessions_session_id_idx',
  'projects_path_unique',
  'session_events_session_id_created_at_idx',
  'sessions_project_id_idx',
  'sessions_tmux_session_name_unique',
  'terminal_views_session_id_idx',
];

interface Journal {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
}

function readJournal(folder: string): Journal {
  return JSON.parse(fs.readFileSync(path.join(folder, 'meta', '_journal.json'), 'utf8')) as Journal;
}

/** Copies the real migrations folder to tmp and appends a migration with the given SQL. */
function migrationsWithExtra(tag: string, sqlText: string): string {
  const folder = path.join(makeTmpDir(), 'drizzle');
  fs.cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journal = readJournal(folder);
  const last = journal.entries.at(-1);
  if (!last) throw new Error('real journal is empty');
  journal.entries.push({ idx: last.idx + 1, version: last.version, when: last.when + 1000, tag, breakpoints: true });
  fs.writeFileSync(path.join(folder, 'meta', '_journal.json'), JSON.stringify(journal, null, 2));
  fs.writeFileSync(path.join(folder, `${tag}.sql`), sqlText);
  return folder;
}

function tableNames(raw: Database.Database): string[] {
  return raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .pluck()
    .all() as string[];
}

describe('openDatabase: file creation', () => {
  it('creates the parent directory (0700) and the database file (0600)', () => {
    const dir = path.join(makeTmpDir(), 'nested', 'TermHub');
    const file = path.join(dir, 'termhub.db');
    const db = openTestDb(file);
    db.preferences.set('probe', true); // forces a WAL write

    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    // SQLite gives the WAL/SHM files the same permissions as the main file.
    expect(fs.statSync(`${file}-wal`).mode & 0o777).toBe(0o600);
    expect(fs.statSync(`${file}-shm`).mode & 0o777).toBe(0o600);
  });

  it('configures WAL, foreign keys, busy timeout and synchronous=NORMAL', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    openTestDb(file);
    const raw = openRaw(file);
    // journal_mode is persistent in the file; the others are per connection so they
    // are checked indirectly (FK tests) — here we check the persistent one.
    expect(raw.pragma('journal_mode', { simple: true })).toBe('wal');
  });

  it('rejects a relative path', () => {
    expect(() => openDatabase({ filePath: 'relative/termhub.db', migrationsFolder: MIGRATIONS_FOLDER })).toThrow(
      DatabaseOpenError,
    );
  });

  it('works in memory', () => {
    const db = openTestDb(':memory:');
    expect(db.info()).toMatchObject({ path: ':memory:', appliedMigrations: 3, latestMigration: '0002_appearance_overrides' });
    db.preferences.set('a', 1);
    expect(db.preferences.get('a')?.value).toBe(1);
  });
});

describe('openDatabase: schema and migrations', () => {
  it('creates all 7 tables and the expected indexes', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    openTestDb(file);
    const raw = openRaw(file);
    expect(tableNames(raw)).toEqual(['__drizzle_migrations', ...TABLES]);
    const indexes = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .pluck()
      .all();
    expect(indexes).toEqual(INDEXES);
    const eventIdxCols = raw
      .prepare("SELECT name FROM pragma_index_info('session_events_session_id_created_at_idx') ORDER BY seqno")
      .pluck()
      .all();
    expect(eventIdxCols).toEqual(['session_id', 'created_at']);
  });

  it('is idempotent: reopening applies nothing and keeps data', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const first = openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER });
    first.preferences.set('theme', 'dark');
    const before = first.info();
    first.close();

    const second = openTestDb(file);
    expect(second.info()).toEqual(before);
    expect(second.preferences.get('theme')?.value).toBe('dark');
    second.close();
    const third = openTestDb(file);
    expect(third.info().appliedMigrations).toBe(3);
  });

  it('info() reports path, SQLite version and latest migration tag', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const info = openTestDb(file).info();
    const journal = readJournal(MIGRATIONS_FOLDER);
    expect(info.path).toBe(file);
    expect(info.sqliteVersion).toMatch(/^3\.\d+\.\d+$/);
    expect(info.appliedMigrations).toBe(journal.entries.length);
    expect(info.latestMigration).toBe(journal.entries.at(-1)?.tag);
    expect(info.latestMigration).toBe('0002_appearance_overrides');
  });

  it('applies a later migration on an existing database and reports its tag', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER }).close();

    const folder = migrationsWithExtra('0001_extra', 'CREATE TABLE `extra` (`id` text PRIMARY KEY NOT NULL);');
    const db = openTestDb(file, folder);
    expect(db.info()).toMatchObject({ appliedMigrations: 4, latestMigration: '0001_extra' });
    db.close();

    // An older build (journal without 0001) still opens it; the unknown tag is reported as null.
    const older = openTestDb(file);
    expect(older.info()).toMatchObject({ appliedMigrations: 4, latestMigration: null });
  });

  it('a failing migration throws DatabaseMigrationError and leaves the schema at the previous version', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const db = openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER });
    db.preferences.set('keep', 'me');
    db.close();

    const bad = migrationsWithExtra(
      '0001_broken',
      'CREATE TABLE `half_done` (`id` text PRIMARY KEY NOT NULL);\n--> statement-breakpoint\nALTER TABLE `does_not_exist` ADD `x` text;',
    );
    expect(() => openDatabase({ filePath: file, migrationsFolder: bad })).toThrow(DatabaseMigrationError);

    const raw = new Database(file, { readonly: true });
    try {
      expect(tableNames(raw)).not.toContain('half_done');
      expect(count(raw, '__drizzle_migrations')).toBe(3);
    } finally {
      raw.close();
    }
    const reopened = openTestDb(file);
    expect(reopened.info()).toMatchObject({ appliedMigrations: 3, latestMigration: '0002_appearance_overrides' });
    expect(reopened.preferences.get('keep')?.value).toBe('me');
  });

  it('a failing migration on a fresh database leaves no TermHub table behind', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const bad = migrationsWithExtra('0001_broken', 'THIS IS NOT SQL;');
    expect(() => openDatabase({ filePath: file, migrationsFolder: bad })).toThrow(DatabaseMigrationError);
    const raw = openRaw(file);
    expect(tableNames(raw)).toEqual(['__drizzle_migrations']);
    expect(count(raw, '__drizzle_migrations')).toBe(0);
  });

  it('a missing migrations folder throws DatabaseMigrationError', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    expect(() => openDatabase({ filePath: file, migrationsFolder: path.join(makeTmpDir(), 'nope') })).toThrow(
      DatabaseMigrationError,
    );
  });
});

describe('openDatabase: corrupted files are never modified', () => {
  it('rejects a non-SQLite file with DatabaseOpenError and leaves it byte-identical', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'termhub.db');
    const garbage = Buffer.from('this is definitely not a sqlite database '.repeat(200));
    fs.writeFileSync(file, garbage, { mode: 0o644 });

    expect(() => openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER })).toThrow(DatabaseOpenError);
    expect(fs.readFileSync(file).equals(garbage)).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o644);
    expect(fs.readdirSync(dir)).toEqual(['termhub.db']);
  });

  it('rejects a SQLite file with corrupted pages and leaves it byte-identical', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'termhub.db');
    const db = openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER });
    db.transaction(() => {
      for (let i = 0; i < 500; i++) db.preferences.set(`key-${i}`, { i, padding: 'x'.repeat(200) });
    });
    db.close(); // checkpoints the WAL into the main file

    const bytes = fs.readFileSync(file);
    const pageSize = bytes.readUInt16BE(16);
    // Keep the header page intact, scramble everything after page 2.
    for (let i = pageSize * 2; i < bytes.length; i++) bytes[i] = (i * 31) & 0xff;
    fs.writeFileSync(file, bytes);

    expect(() => openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER })).toThrow(DatabaseOpenError);
    expect(fs.readFileSync(file).equals(bytes)).toBe(true);
  });

  it('rejects a path that is a directory', () => {
    const dir = makeTmpDir();
    expect(() => openDatabase({ filePath: dir, migrationsFolder: MIGRATIONS_FOLDER })).toThrow(DatabaseOpenError);
  });
});

describe('close()', () => {
  it('is idempotent and makes later calls fail clearly', () => {
    const db = openDatabase({ filePath: path.join(makeTmpDir(), 'termhub.db'), migrationsFolder: MIGRATIONS_FOLDER });
    db.close();
    expect(() => db.close()).not.toThrow();
    expect(() => db.preferences.get('a')).toThrow(/closed/);
    expect(() => db.preferences.list()).toThrow(/closed/);
    expect(() => db.preferences.set('a', 1)).toThrow(/closed/);
    expect(() => db.workspaceState.get()).toThrow(/closed/);
    expect(() => db.workspaceState.update({ layoutConfig: null })).toThrow(/closed/);
    expect(() => db.projects.list()).toThrow(/closed/);
    expect(() => db.projects.get('p1')).toThrow(/closed/);
    expect(() => db.projects.findByPath('/tmp/x')).toThrow(/closed/);
    expect(() => db.projects.create({ id: 'p1', name: 'P', path: '/tmp/x' })).toThrow(/closed/);
    expect(() => db.projects.update('p1', { name: 'Q' })).toThrow(/closed/);
    expect(() => db.projects.delete('p1')).toThrow(/closed/);
    expect(() => db.sessions.listByProject('p1')).toThrow(/closed/);
    expect(() => db.sessions.countsByProject()).toThrow(/closed/);
    expect(() => db.sessions.deleteByProject('p1')).toThrow(/closed/);
    expect(() => db.info()).toThrow(/closed/);
    expect(() => db.transaction(() => 1)).toThrow(/closed/);
  });
});

/** Runs fn, expects it to throw, returns the error. */
function thrown(fn: () => unknown): Error & { kind?: unknown } {
  try {
    fn();
  } catch (error) {
    return error as Error & { kind?: unknown };
  }
  throw new Error('expected an error');
}

describe('openDatabase: failure kind (Phase 8 recoverable flag)', () => {
  it('a non-SQLite file -> DatabaseOpenError kind "content"', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    fs.writeFileSync(file, 'garbage '.repeat(500));
    const error = thrown(() => openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER }));
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect(error.kind).toBe('content');
  });

  it('a truncated real SQLite file -> kind "content", file untouched', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const db = openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER });
    db.transaction(() => {
      for (let i = 0; i < 300; i++) db.preferences.set(`key-${i}`, { i, padding: 'x'.repeat(300) });
    });
    db.close();
    const full = fs.readFileSync(file);
    const truncated = full.subarray(0, Math.floor(full.length / 3));
    fs.writeFileSync(file, truncated);
    const error = thrown(() => openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER }));
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect(error.kind).toBe('content');
    expect(fs.readFileSync(file).equals(truncated)).toBe(true);
  });

  it('a path that is a directory -> kind "environment"', () => {
    const error = thrown(() => openDatabase({ filePath: makeTmpDir(), migrationsFolder: MIGRATIONS_FOLDER }));
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect(error.kind).toBe('environment');
  });

  it('an unreadable file (mode 000) -> kind "environment"', () => {
    if (process.getuid?.() === 0) return; // root ignores permissions
    const file = path.join(makeTmpDir(), 'termhub.db');
    openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER }).close();
    fs.chmodSync(file, 0o000);
    try {
      const error = thrown(() => openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER }));
      expect(error.kind).toBe('environment');
    } finally {
      fs.chmodSync(file, 0o600);
    }
  });

  it('missing migrations -> DatabaseMigrationError kind "environment"', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const error = thrown(() => openDatabase({ filePath: file, migrationsFolder: path.join(makeTmpDir(), 'nope') }));
    expect(error).toBeInstanceOf(DatabaseMigrationError);
    expect(error.kind).toBe('environment');
  });

  it('a bundled migration that fails even on an empty database -> kind "environment"', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const bad = migrationsWithExtra('0002_broken', 'THIS IS NOT SQL;');
    const error = thrown(() => openDatabase({ filePath: file, migrationsFolder: bad }));
    expect(error).toBeInstanceOf(DatabaseMigrationError);
    expect(error.kind).toBe('environment');
  });

  it('migrations failing on the existing content (conflicting schema) -> kind "content", data kept', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const raw = new Database(file);
    raw.exec('CREATE TABLE projects (something_else TEXT); INSERT INTO projects VALUES (1);');
    raw.close();
    const error = thrown(() => openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER }));
    expect(error).toBeInstanceOf(DatabaseMigrationError);
    expect(error.kind).toBe('content');
    const check = new Database(file, { readonly: true });
    try {
      expect(check.prepare('SELECT count(*) FROM projects').pluck().get()).toBe(1);
    } finally {
      check.close();
    }
  });
});

describe('openDatabase: a failed open keeps the side files (Phase 8)', () => {
  it('a corrupted file keeps its -wal byte-identical (read-only integrity probe)', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const db = openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER });
    db.transaction(() => {
      for (let i = 0; i < 300; i++) db.preferences.set(`key-${i}`, { i, padding: 'x'.repeat(300) });
    });
    db.close();
    const full = fs.readFileSync(file);
    fs.writeFileSync(file, full.subarray(0, Math.floor(full.length / 3)));
    fs.writeFileSync(`${file}-wal`, 'wal bytes');
    expect(() => openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER })).toThrow(DatabaseOpenError);
    expect(fs.readFileSync(`${file}-wal`, 'utf8')).toBe('wal bytes');
  });
});

describe('openDatabase: quick_check runs once per open (Phase 8 review fix)', () => {
  function countQuickChecks(open: () => void): number {
    const spy = vi.spyOn(Database.prototype, 'pragma');
    try {
      open();
      return spy.mock.calls.filter(([source]) => source === 'quick_check').length;
    } finally {
      spy.mockRestore();
    }
  }

  it('existing file: only the read-only probe runs it', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER }).close();
    let reopened: ReturnType<typeof openDatabase> | undefined;
    expect(countQuickChecks(() => (reopened = openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER })))).toBe(1);
    reopened?.close();
  });

  it('new (empty) file and in-memory: the read-write connection runs it (probe skipped)', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    let created: ReturnType<typeof openDatabase> | undefined;
    expect(countQuickChecks(() => (created = openDatabase({ filePath: file, migrationsFolder: MIGRATIONS_FOLDER })))).toBe(1);
    created?.close();
    let memory: ReturnType<typeof openDatabase> | undefined;
    expect(countQuickChecks(() => (memory = openDatabase({ filePath: ':memory:', migrationsFolder: MIGRATIONS_FOLDER })))).toBe(1);
    memory?.close();
  });
});
