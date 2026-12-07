import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../logger';

/**
 * Phase 10: an import killed half-way (app crash, SIGKILL) can leave its
 * private work files in userData. Remove them at startup, before the
 * database opens. Only the exact names created by the import are matched:
 * - `<db>.import-<12 hex>.tmp` (and its SQLite side files),
 * - `.termhub-snapshot-<suffix>` directories (private copies of the source).
 * The set-aside database `<db>.pre-import-<ts>` is a backup and is NEVER
 * removed. Safe at startup: the single-instance lock guarantees that no
 * import is running.
 */
export function removeStaleImportFiles(userDataDir: string, dbFileName: string, logger: Logger): number {
  let entries: string[];
  try {
    entries = readdirSync(userDataDir);
  } catch {
    return 0;
  }
  const escaped = dbFileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tmpFile = new RegExp(`^${escaped}\\.import-[0-9a-f]{12}\\.tmp(-wal|-shm|-journal)?$`);
  const snapshotDir = /^\.termhub-snapshot-[A-Za-z0-9]{6}$/;
  let removed = 0;
  for (const name of entries) {
    if (!tmpFile.test(name) && !snapshotDir.test(name)) continue;
    try {
      rmSync(join(userDataDir, name), { recursive: true, force: true });
      removed += 1;
    } catch {
      logger.warn('could not remove a stale import file');
    }
  }
  if (removed > 0) logger.info('stale import files removed', { count: removed });
  return removed;
}
