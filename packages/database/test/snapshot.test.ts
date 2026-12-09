import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DatabaseSnapshotError, openDatabase, snapshotDatabase } from '../src';
import { MIGRATIONS_FOLDER, insertProject, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

/** name -> sha256 of every entry of a directory (byte-identity check). */
function dirState(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of fs.readdirSync(dir).sort()) {
    out[name] = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex');
  }
  return out;
}

/** A source database closed cleanly (no side files), with 2 projects and 1 session. */
function makeSource(dir: string, migrationsFolder = MIGRATIONS_FOLDER): string {
  const file = path.join(dir, 'termhub.db');
  const db = openDatabase({ filePath: file, migrationsFolder });
  db.close();
  const raw = openRaw(file);
  insertProject(raw, 'p1');
  insertProject(raw, 'p2');
  insertSession(raw, 's1', 'p1');
  raw.close();
  return file;
}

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

async function expectSnapshotError(promise: Promise<unknown>, reason: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(DatabaseSnapshotError);
  expect((error as DatabaseSnapshotError).reason).toBe(reason);
}

describe('snapshotDatabase (Phase 10 import)', () => {
  it('copies a cleanly closed source; the source folder stays byte-identical (no -wal/-shm created)', async () => {
    const sourceDir = makeTmpDir();
    const source = makeSource(sourceDir);
    const before = dirState(sourceDir);
    expect(Object.keys(before)).toEqual(['termhub.db']);

    const targetDir = makeTmpDir();
    const target = path.join(targetDir, 'termhub.db.import.tmp');
    const counts = await snapshotDatabase({ sourcePath: source, targetPath: target, migrationsFolder: MIGRATIONS_FOLDER });

    expect(counts).toEqual({ projects: 2, sessions: 1 });
    expect(dirState(sourceDir)).toEqual(before);
    // Only the snapshot remains (working copy removed, no side files), mode 0600.
    expect(fs.readdirSync(targetDir)).toEqual(['termhub.db.import.tmp']);
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    const db = openTestDb(target);
    expect(db.projects.list().map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(db.sessions.getById('s1')?.projectId).toBe('p1');
  });

  it('includes uncheckpointed WAL data of a live writer; source, -wal and -shm stay byte-identical', async () => {
    const sourceDir = makeTmpDir();
    const source = makeSource(sourceDir);
    const writer = openRaw(source);
    writer.pragma('journal_mode = WAL');
    writer.pragma('wal_autocheckpoint = 0');
    insertProject(writer, 'p3');
    const before = dirState(sourceDir);
    expect(Object.keys(before)).toEqual(['termhub.db', 'termhub.db-shm', 'termhub.db-wal']);

    const target = path.join(makeTmpDir(), 'snap.db');
    const counts = await snapshotDatabase({ sourcePath: source, targetPath: target, migrationsFolder: MIGRATIONS_FOLDER });

    expect(counts).toEqual({ projects: 3, sessions: 1 });
    expect(dirState(sourceDir)).toEqual(before);
  });

  it('upgrades a source at an older migration', async () => {
    const source = makeSource(makeTmpDir(), migrationsAt0000());
    const target = path.join(makeTmpDir(), 'snap.db');
    const counts = await snapshotDatabase({ sourcePath: source, targetPath: target, migrationsFolder: MIGRATIONS_FOLDER });
    expect(counts).toEqual({ projects: 2, sessions: 1 });
    expect(openTestDb(target).info()).toMatchObject({ latestMigration: '0002_appearance_overrides' });
  });

  it('refuses a source migrated by a newer build (never downgraded); nothing left behind', async () => {
    const sourceDir = makeTmpDir();
    const source = makeSource(sourceDir);
    const raw = openRaw(source);
    raw.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)').run('future', 9_999_999_999_999);
    raw.close();
    const before = dirState(sourceDir);
    const targetDir = makeTmpDir();
    const target = path.join(targetDir, 'snap.db');

    await expectSnapshotError(
      snapshotDatabase({ sourcePath: source, targetPath: target, migrationsFolder: MIGRATIONS_FOLDER }),
      'newer-schema',
    );
    expect(fs.readdirSync(targetDir)).toEqual([]);
    expect(dirState(sourceDir)).toEqual(before);
  });

  it('refuses a file that is not a database, a missing file and a symlink', async () => {
    const dir = makeTmpDir();
    const notDb = path.join(dir, 'garbage.db');
    fs.writeFileSync(notDb, 'this is not a database'.repeat(100));
    const real = makeSource(makeTmpDir());
    const link = path.join(dir, 'link.db');
    fs.symlinkSync(real, link);
    const targetDir = makeTmpDir();
    const target = path.join(targetDir, 'snap.db');

    await expectSnapshotError(
      snapshotDatabase({ sourcePath: notDb, targetPath: target, migrationsFolder: MIGRATIONS_FOLDER }),
      'unreadable',
    );
    await expectSnapshotError(
      snapshotDatabase({ sourcePath: path.join(dir, 'none.db'), targetPath: target, migrationsFolder: MIGRATIONS_FOLDER }),
      'missing',
    );
    await expectSnapshotError(
      snapshotDatabase({ sourcePath: link, targetPath: target, migrationsFolder: MIGRATIONS_FOLDER }),
      'missing',
    );
    expect(fs.readdirSync(targetDir)).toEqual([]);
  });

  it('never overwrites an existing target nor targets the source itself', async () => {
    const source = makeSource(makeTmpDir());
    const target = path.join(makeTmpDir(), 'snap.db');
    fs.writeFileSync(target, 'keep');
    await expect(
      snapshotDatabase({ sourcePath: source, targetPath: target, migrationsFolder: MIGRATIONS_FOLDER }),
    ).rejects.toThrow(TypeError);
    expect(fs.readFileSync(target, 'utf8')).toBe('keep');
    await expect(
      snapshotDatabase({ sourcePath: source, targetPath: source, migrationsFolder: MIGRATIONS_FOLDER }),
    ).rejects.toThrow(TypeError);
  });
});

describe('TermHubDatabase.rowCounts (Phase 10)', () => {
  it('counts raw rows of projects and sessions', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const db = openTestDb(file);
    expect(db.rowCounts()).toEqual({ projects: 0, sessions: 0 });
    const raw = openRaw(file);
    insertProject(raw, 'p1');
    insertSession(raw, 's1', 'p1');
    expect(db.rowCounts()).toEqual({ projects: 1, sessions: 1 });
  });
});
