import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach } from 'vitest';
import { openDatabase, type TermHubDatabase } from '../src';

/** The real, committed migrations folder. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url));

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

/** Fresh temp directory, removed after the current test. */
export function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termhub-db-test-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Opens a TermHub database closed automatically after the test. */
export function openTestDb(filePath: string, migrationsFolder = MIGRATIONS_FOLDER): TermHubDatabase {
  const db = openDatabase({ filePath, migrationsFolder });
  cleanups.push(() => db.close());
  return db;
}

/** Second raw connection to the same file (FKs enabled: the pragma is per connection). */
export function openRaw(filePath: string): Database.Database {
  const raw = new Database(filePath);
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');
  cleanups.push(() => raw.close());
  return raw;
}

export function insertProject(raw: Database.Database, id: string, projectPath = `/tmp/projects/${id}`): void {
  const now = Date.now();
  raw
    .prepare('INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, `Project ${id}`, projectPath, now, now);
}

export function insertSession(
  raw: Database.Database,
  id: string,
  projectId: string,
  overrides: { agentType?: string; status?: string } = {},
): void {
  const now = Date.now();
  raw
    .prepare(
      `INSERT INTO sessions (id, project_id, name, agent_type, working_directory, tmux_session_name, status,
         startup_config, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      projectId,
      `Session ${id}`,
      overrides.agentType ?? 'shell',
      '/tmp',
      `termhub-${id}`,
      overrides.status ?? 'running',
      JSON.stringify({ shell: '/bin/zsh' }),
      now,
      now,
    );
}

export function count(raw: Database.Database, table: string): number {
  return raw.prepare(`SELECT count(*) FROM "${table}"`).pluck().get() as number;
}

/** Copy of the real migrations folder truncated after `lastTag` (what an older build shipped). */
export function migrationsUpTo(lastTag: string): string {
  const folder = path.join(makeTmpDir(), 'drizzle');
  fs.cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalPath = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as { entries: Array<{ tag: string }> };
  const end = journal.entries.findIndex((e) => e.tag === lastTag);
  if (end < 0) throw new Error(`unknown migration ${lastTag}`);
  const kept = new Set(journal.entries.slice(0, end + 1).map((e) => `${e.tag}.sql`));
  journal.entries = journal.entries.slice(0, end + 1);
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  for (const name of fs.readdirSync(folder)) {
    if (name.endsWith('.sql') && !kept.has(name)) fs.rmSync(path.join(folder, name));
  }
  return folder;
}
