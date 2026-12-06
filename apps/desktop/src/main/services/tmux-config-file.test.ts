import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeTmuxConfigFile } from './tmux-config-file';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'termhub-tmuxconf-'));
  file = join(dir, 'tmux.conf');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const modeOf = async (path: string) => (await stat(path)).mode & 0o777;

describe('writeTmuxConfigFile', () => {
  it('creates the file with mode 0600 and leaves no temporary file', async () => {
    await expect(writeTmuxConfigFile(file, 'set -g prefix None\n')).resolves.toEqual({ changed: true });
    expect(await readFile(file, 'utf8')).toBe('set -g prefix None\n');
    expect(await modeOf(file)).toBe(0o600);
    expect(await readdir(dir)).toEqual(['tmux.conf']);
  });

  it('does not rewrite an identical file (same inode, same mtime)', async () => {
    await writeTmuxConfigFile(file, 'a\n');
    const before = await stat(file);
    await expect(writeTmuxConfigFile(file, 'a\n')).resolves.toEqual({ changed: false });
    const after = await stat(file);
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBe(before.mtimeMs);
  });

  it('re-enforces 0600 on an identical file with a wider mode', async () => {
    await writeFile(file, 'a\n', { mode: 0o644 });
    await chmod(file, 0o644);
    await expect(writeTmuxConfigFile(file, 'a\n')).resolves.toEqual({ changed: false });
    expect(await modeOf(file)).toBe(0o600);
  });

  it('atomically replaces a file whose content changed (new inode, 0600)', async () => {
    await writeFile(file, 'old\n', { mode: 0o644 });
    const before = await stat(file);
    await expect(writeTmuxConfigFile(file, 'new\n')).resolves.toEqual({ changed: true });
    const after = await stat(file);
    expect(await readFile(file, 'utf8')).toBe('new\n');
    expect(after.ino).not.toBe(before.ino); // replaced by rename, not rewritten in place
    expect(await modeOf(file)).toBe(0o600);
    expect(await readdir(dir)).toEqual(['tmux.conf']);
  });

  it('creates a missing parent directory', async () => {
    const nested = join(dir, 'sub', 'tmux.conf');
    await writeTmuxConfigFile(nested, 'x\n');
    expect(await readFile(nested, 'utf8')).toBe('x\n');
  });

  it('fails without leaving a temporary file when the target is not a regular file', async () => {
    const target = join(dir, 'conf-dir');
    await mkdir(target);
    await expect(writeTmuxConfigFile(target, 'x\n')).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(['conf-dir']);
  });
});
