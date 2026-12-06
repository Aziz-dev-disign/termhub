import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** File name of the TermHub-owned tmux config, inside Electron's userData. */
export const TMUX_CONFIG_FILE_NAME = 'tmux.conf';

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

export interface WriteTmuxConfigResult {
  /** false when the file already had exactly this content (not rewritten). */
  changed: boolean;
}

/**
 * Writes the TermHub tmux config (content from `buildTmuxConfig()`).
 *
 * - Idempotent: an identical file is left untouched (its mode is still
 *   re-enforced to 0600).
 * - Atomic: written to a temporary file (created exclusively, mode 0600) in
 *   the same directory, fsync'ed, then renamed over the target, so tmux never
 *   reads a partially written config. The temporary file is removed on error.
 */
export async function writeTmuxConfigFile(filePath: string, content: string): Promise<WriteTmuxConfigResult> {
  const current = await readFile(filePath, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (current === content) {
    await chmod(filePath, FILE_MODE);
    return { changed: false };
  }

  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  const tmpPath = join(dir, `.${basename(filePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await open(tmpPath, 'wx', FILE_MODE);
    try {
      await handle.writeFile(content, 'utf8');
      // The umask may have narrowed the mode, never widened it; make it exact.
      await handle.chmod(FILE_MODE);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmpPath, filePath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
  return { changed: true };
}
