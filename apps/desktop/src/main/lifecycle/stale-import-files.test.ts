import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeStaleImportFiles } from './stale-import-files';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('removeStaleImportFiles', () => {
  it('removes only the import work files; keeps the database and the pre-import backup', () => {
    const dir = mkdtempSync(join(tmpdir(), 'termhub-stale-'));
    dirs.push(dir);
    const keep = [
      'termhub.db',
      'termhub.db-wal',
      'termhub.db.pre-import-2026-12-07T10-00-00-000Z',
      'termhub.db.corrupt-2026-12-07T10-00-00-000Z',
      'termhub.db.import-xyz.tmp',
      'other.db.import-0123456789ab.tmp',
      'tmux.conf',
    ];
    for (const f of keep) writeFileSync(join(dir, f), 'x');
    for (const f of ['termhub.db.import-0123456789ab.tmp', 'termhub.db.import-0123456789ab.tmp-wal']) {
      writeFileSync(join(dir, f), 'x');
    }
    mkdirSync(join(dir, '.termhub-snapshot-AbC123'));
    writeFileSync(join(dir, '.termhub-snapshot-AbC123', 'copy.db'), 'x');

    expect(removeStaleImportFiles(dir, 'termhub.db', logger)).toBe(3);
    expect(readdirSync(dir).sort()).toEqual([...keep].sort());
  });

  it('missing directory: no-op', () => {
    expect(removeStaleImportFiles(join(tmpdir(), 'termhub-does-not-exist-xyz'), 'termhub.db', logger)).toBe(0);
    expect(existsSync(join(tmpdir(), 'termhub-does-not-exist-xyz'))).toBe(false);
  });
});
