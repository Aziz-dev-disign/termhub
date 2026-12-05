import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectPathInvalidError, type ProjectPathInvalidReason } from './errors';
import { canonicalizeProjectPath, checkProjectAvailability, type AvailabilityFs } from './project-paths';

let dir: string;
const restorePermissions: string[] = [];

beforeEach(() => {
  // realpath of the tmp root itself (/var -> /private/var on macOS).
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'termhub-paths-')));
});

afterEach(() => {
  while (restorePermissions.length > 0) chmodSync(restorePermissions.pop() as string, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

function lockDown(path: string): void {
  chmodSync(path, 0o000);
  restorePermissions.push(path);
}

async function expectInvalid(input: string, reason: ProjectPathInvalidReason): Promise<void> {
  const error = await canonicalizeProjectPath(input).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(ProjectPathInvalidError);
  expect((error as ProjectPathInvalidError).reason).toBe(reason);
}

describe('canonicalizeProjectPath', () => {
  it('returns the canonical path of an existing, readable directory', async () => {
    const project = join(dir, 'app');
    mkdirSync(project);
    await expect(canonicalizeProjectPath(project)).resolves.toBe(project);
    await expect(canonicalizeProjectPath(`${project}/`)).resolves.toBe(project);
    await expect(canonicalizeProjectPath(`${dir}/./other/../app`)).resolves.toBe(project);
  });

  it('refuses relative paths', async () => {
    await expectInvalid('relative/folder', 'not-absolute');
    await expectInvalid('./app', 'not-absolute');
    await expectInvalid('', 'not-absolute');
  });

  it('refuses a missing folder (and a path under a file)', async () => {
    await expectInvalid(join(dir, 'nope'), 'not-found');
    writeFileSync(join(dir, 'file.txt'), 'x');
    await expectInvalid(join(dir, 'file.txt', 'child'), 'not-found');
  });

  it('refuses a file', async () => {
    writeFileSync(join(dir, 'file.txt'), 'x');
    await expectInvalid(join(dir, 'file.txt'), 'not-directory');
  });

  it('refuses a folder without read/traverse permission', async () => {
    const locked = join(dir, 'locked');
    mkdirSync(locked);
    lockDown(locked);
    await expectInvalid(locked, 'permission-denied');
  });

  it('refuses a folder inside a non-traversable parent', async () => {
    const parent = join(dir, 'parent');
    mkdirSync(join(parent, 'child'), { recursive: true });
    lockDown(parent);
    await expectInvalid(join(parent, 'child'), 'permission-denied');
  });

  it('refuses the root folder, directly or through a symlink', async () => {
    await expectInvalid('/', 'root');
    await expectInvalid('/./', 'root');
    await expectInvalid('/tmp/..', 'root');
    symlinkSync('/', join(dir, 'to-root'));
    await expectInvalid(join(dir, 'to-root'), 'root');
  });

  it('resolves a symlink to its target', async () => {
    const target = join(dir, 'target');
    mkdirSync(target);
    symlinkSync(target, join(dir, 'link'));
    await expect(canonicalizeProjectPath(join(dir, 'link'))).resolves.toBe(target);
  });

  it('refuses a dangling symlink', async () => {
    symlinkSync(join(dir, 'gone'), join(dir, 'dangling'));
    await expectInvalid(join(dir, 'dangling'), 'not-found');
  });

  it('returns the on-disk letter case on a case-insensitive volume', async () => {
    const project = join(dir, 'MyProject');
    mkdirSync(project);
    const differentCase = join(dir, 'myproject');
    if (!existsSync(differentCase)) {
      // Case-sensitive volume: the assertion does not apply.
      await expectInvalid(differentCase, 'not-found');
      return;
    }
    await expect(canonicalizeProjectPath(differentCase)).resolves.toBe(project);
    await expect(canonicalizeProjectPath(join(dir, 'MYPROJECT'))).resolves.toBe(project);
  });

  it('error messages are user-safe and do not echo the path', async () => {
    const error = (await canonicalizeProjectPath(join(dir, 'secret-name')).catch((err: unknown) => err)) as Error;
    expect(error.message).toBe('The folder does not exist.');
    expect(error.message).not.toContain('secret-name');
  });
});

describe('checkProjectAvailability', () => {
  it('reports an existing readable directory as available', async () => {
    await expect(checkProjectAvailability(dir)).resolves.toBe('available');
  });

  it('reports a missing folder (or missing parent) as missing', async () => {
    await expect(checkProjectAvailability(join(dir, 'gone'))).resolves.toBe('missing');
    await expect(checkProjectAvailability(join(dir, 'gone', 'deeper'))).resolves.toBe('missing');
    writeFileSync(join(dir, 'file'), 'x');
    await expect(checkProjectAvailability(join(dir, 'file', 'child'))).resolves.toBe('missing');
  });

  it('reports a file or a permission-denied folder as inaccessible', async () => {
    writeFileSync(join(dir, 'file'), 'x');
    await expect(checkProjectAvailability(join(dir, 'file'))).resolves.toBe('inaccessible');
    const locked = join(dir, 'locked');
    mkdirSync(locked);
    lockDown(locked);
    await expect(checkProjectAvailability(locked)).resolves.toBe('inaccessible');
  });

  it('reports EPERM from stat as inaccessible', async () => {
    const fs: AvailabilityFs = {
      stat: () => Promise.reject(Object.assign(new Error('denied'), { code: 'EPERM' })),
      access: () => Promise.resolve(),
    };
    await expect(checkProjectAvailability('/Volumes/x', { fs })).resolves.toBe('inaccessible');
  });

  it('times out a hanging check as inaccessible', async () => {
    const access = vi.fn(() => Promise.resolve());
    const fs: AvailabilityFs = { stat: () => new Promise(() => undefined), access };
    const started = Date.now();
    await expect(checkProjectAvailability('/Volumes/slow-nas/project', { fs, timeoutMs: 50 })).resolves.toBe(
      'inaccessible',
    );
    expect(Date.now() - started).toBeLessThan(1000);
    expect(access).not.toHaveBeenCalled();
  });

  it('times out a hanging access check as inaccessible', async () => {
    const fs: AvailabilityFs = {
      stat: () => Promise.resolve({ isDirectory: () => true }),
      access: () => new Promise(() => undefined),
    };
    await expect(checkProjectAvailability('/Volumes/slow', { fs, timeoutMs: 50 })).resolves.toBe('inaccessible');
  });

  it('never mutates the folder', async () => {
    const project = join(dir, 'p');
    mkdirSync(project);
    writeFileSync(join(project, 'keep.txt'), 'data');
    await checkProjectAvailability(project);
    expect(existsSync(join(project, 'keep.txt'))).toBe(true);
  });
});
