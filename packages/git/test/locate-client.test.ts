import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { GitStatus } from '@termhub/shared';
import {
  buildGitEnv,
  createGitClient,
  GitSpawnError,
  locateGit,
  REASON_CLT_MISSING,
  REASON_NOT_INSTALLED,
  REASON_OVERRIDE_INVALID,
  type ReadGitStatusOptions,
} from '../src';
import { makeTmpDir, TEST_GIT_ENV, writeScript } from './helpers';

const ENV = { PATH: '/usr/bin:/bin' };

describe('locateGit', () => {
  it('TERMHUB_GIT_PATH: relative, missing, directory or non-executable -> unavailable', async () => {
    const tmp = makeTmpDir();
    fs.writeFileSync(path.join(tmp, 'plain'), 'x', { mode: 0o644 });
    for (const explicitPath of ['git', 'bin/git', path.join(tmp, 'nope'), tmp, path.join(tmp, 'plain')]) {
      await expect(locateGit({ pathDirs: [], env: ENV, explicitPath })).resolves.toEqual({ ok: false, reason: REASON_OVERRIDE_INVALID });
    }
  });

  it('TERMHUB_GIT_PATH: an executable file is used as is (PATH ignored)', async () => {
    const tmp = makeTmpDir();
    const fake = writeScript(tmp, 'my-git', 'exit 0');
    const other = makeTmpDir();
    writeScript(other, 'git', 'exit 0');
    await expect(locateGit({ pathDirs: [other], env: ENV, explicitPath: fake })).resolves.toEqual({ ok: true, executable: fake });
  });

  it('first git on the login-shell PATH wins; non-absolute and non-executable entries are skipped', async () => {
    const a = makeTmpDir();
    const b = makeTmpDir();
    fs.writeFileSync(path.join(a, 'git'), 'not executable', { mode: 0o644 });
    const inB = writeScript(b, 'git', 'exit 0');
    const result = await locateGit({ pathDirs: ['relative/dir', a, b], env: ENV, shimPath: path.join(a, 'no-shim') });
    expect(result).toEqual({ ok: true, executable: inB });
  });

  it('no git anywhere -> not installed', async () => {
    const empty = makeTmpDir();
    await expect(locateGit({ pathDirs: [empty], env: ENV, shimPath: path.join(empty, 'git-shim') })).resolves.toEqual({
      ok: false,
      reason: REASON_NOT_INSTALLED,
    });
  });

  describe('Apple /usr/bin/git shim (simulated): the shim is never run when the developer tools are missing', () => {
    function setup(xcodeSelectBody: string) {
      const tmp = makeTmpDir();
      const ran = path.join(tmp, 'shim-ran');
      const shim = writeScript(tmp, 'git', `touch '${ran}'`);
      const xcodeSelect = writeScript(tmp, 'xcode-select', xcodeSelectBody);
      return { tmp, ran, shim, xcodeSelect };
    }

    it('xcode-select -p fails (no developer directory) -> CLT missing', async () => {
      const { ran, shim, xcodeSelect, tmp } = setup(`echo "xcode-select: error: unable to get active developer directory" >&2\nexit 2`);
      const result = await locateGit({ pathDirs: [tmp], env: ENV, shimPath: shim, xcodeSelectPath: xcodeSelect });
      expect(result).toEqual({ ok: false, reason: REASON_CLT_MISSING });
      expect(fs.existsSync(ran)).toBe(false);
    });

    it('developer directory without usr/bin/git (CLT removed) -> CLT missing', async () => {
      const devDir = makeTmpDir();
      const { ran, shim, xcodeSelect } = setup(`echo '${devDir}'`);
      const result = await locateGit({ pathDirs: [], env: ENV, shimPath: shim, xcodeSelectPath: xcodeSelect });
      expect(result).toEqual({ ok: false, reason: REASON_CLT_MISSING });
      expect(fs.existsSync(ran)).toBe(false);
    });

    it('developer directory with usr/bin/git -> the shim is used (fallback when git is not on PATH)', async () => {
      const devDir = makeTmpDir();
      fs.mkdirSync(path.join(devDir, 'usr', 'bin'), { recursive: true });
      writeScript(path.join(devDir, 'usr', 'bin'), 'git', 'exit 0');
      const { ran, shim, xcodeSelect } = setup(`echo '${devDir}'`);
      const result = await locateGit({ pathDirs: [makeTmpDir()], env: ENV, shimPath: shim, xcodeSelectPath: xcodeSelect });
      expect(result).toEqual({ ok: true, executable: shim });
      expect(fs.existsSync(ran)).toBe(false);
    });

    it('TERMHUB_GIT_PATH pointing at the shim is checked the same way', async () => {
      const { shim, xcodeSelect } = setup('exit 2');
      await expect(locateGit({ pathDirs: [], env: ENV, explicitPath: shim, shimPath: shim, xcodeSelectPath: xcodeSelect })).resolves.toEqual({
        ok: false,
        reason: REASON_CLT_MISSING,
      });
    });
  });
});

describe('buildGitEnv', () => {
  it('drops inherited GIT_* / EDITOR / VISUAL, forces the safe variables, applies extra last', () => {
    const env = buildGitEnv(
      { PATH: '/p', HOME: '/h', GIT_DIR: '/x', GIT_CONFIG_PARAMETERS: "'core.fsmonitor'='/evil'", EDITOR: 'vim', VISUAL: 'code', LC_ALL: 'fr_FR', UNSET: undefined },
      { GIT_CONFIG_GLOBAL: '/dev/null' },
    );
    expect(env).toEqual({
      PATH: '/p',
      HOME: '/h',
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      LC_ALL: 'C',
      GIT_PAGER: 'cat',
      PAGER: 'cat',
      GIT_EDITOR: ':',
      GIT_ALLOW_PROTOCOL: '',
      GIT_NO_LAZY_FETCH: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    });
  });
});

describe('createGitClient', () => {
  const repoStatus = (directory: string): GitStatus => ({ state: 'not-repository', directory, checkedAt: 1 });

  it('locates once, passes the sanitized env and the executable to the reader', async () => {
    const locate = vi.fn(async () => ({ ok: true as const, executable: '/fake/git' }));
    const read = vi.fn(async (dir: string, _options: ReadGitStatusOptions) => repoStatus(dir));
    const resolveEnvironment = vi.fn(async () => ({ pathDirs: ['/a'], env: { PATH: '/a', GIT_DIR: '/evil' } }));
    const client = createGitClient({ resolveEnvironment, locate, read, extraEnv: { GIT_CONFIG_NOSYSTEM: '1' } });
    await client.status('/d1');
    await client.status('/d2');
    expect(locate).toHaveBeenCalledTimes(1);
    expect(resolveEnvironment).toHaveBeenCalledTimes(1);
    const [dir, options] = read.mock.calls[1]!;
    expect(dir).toBe('/d2');
    expect(options).toMatchObject({ executable: '/fake/git' });
    expect(options.env.GIT_DIR).toBeUndefined();
    expect(options.env.GIT_CONFIG_NOSYSTEM).toBe('1');
    expect(options.env.GIT_OPTIONAL_LOCKS).toBe('0');
  });

  it('unavailable is cached, then re-checked after the retry delay', async () => {
    let now = 1000;
    const locate = vi.fn(async () => ({ ok: false as const, reason: 'nope' }));
    const read = vi.fn();
    const client = createGitClient({ resolveEnvironment: async () => ({ pathDirs: [], env: {} }), locate, read, now: () => now, unavailableRetryMs: 500 });
    await expect(client.status('/d')).resolves.toEqual({ state: 'unavailable', reason: 'nope', checkedAt: 1000 });
    now = 1400;
    await client.status('/d');
    expect(locate).toHaveBeenCalledTimes(1);
    now = 1600;
    await client.status('/d');
    expect(locate).toHaveBeenCalledTimes(2);
    expect(read).not.toHaveBeenCalled();
  });

  it('a vanished executable -> unavailable, re-located on the next call', async () => {
    const locate = vi.fn(async () => ({ ok: true as const, executable: '/fake/git' }));
    const read = vi.fn<(dir: string) => Promise<GitStatus>>().mockRejectedValueOnce(new GitSpawnError()).mockImplementation(async (dir) => repoStatus(dir));
    const client = createGitClient({ resolveEnvironment: async () => ({ pathDirs: [], env: {} }), locate, read, now: () => 5 });
    await expect(client.status('/d')).resolves.toEqual({ state: 'unavailable', reason: 'Git could not be started.', checkedAt: 5 });
    await expect(client.status('/d')).resolves.toMatchObject({ state: 'not-repository' });
    expect(locate).toHaveBeenCalledTimes(2);
  });

  it('environment resolution failure still yields a state (never rejects)', async () => {
    const client = createGitClient({
      resolveEnvironment: async () => {
        throw new Error('boom');
      },
      locate: async () => ({ ok: false, reason: REASON_NOT_INSTALLED }),
      now: () => 7,
    });
    await expect(client.status('/d')).resolves.toEqual({ state: 'unavailable', reason: REASON_NOT_INSTALLED, checkedAt: 7 });
  });

  it('unexpected reader error -> error state', async () => {
    const client = createGitClient({
      resolveEnvironment: async () => ({ pathDirs: [], env: {} }),
      locate: async () => ({ ok: true, executable: '/g' }),
      read: async () => {
        throw new TypeError('bug');
      },
      now: () => 9,
    });
    await expect(client.status('/d')).resolves.toEqual({
      state: 'error',
      directory: '/d',
      reason: 'Unexpected error while reading the Git status.',
      checkedAt: 9,
    });
  });

  it('end to end with a real fake git through TERMHUB_GIT_PATH-style explicit path', async () => {
    const tmp = makeTmpDir();
    const fake = writeScript(tmp, 'git', 'exit 128');
    const client = createGitClient({ resolveEnvironment: async () => ({ pathDirs: [], env: TEST_GIT_ENV }), explicitPath: fake, now: () => 3 });
    await expect(client.status(tmp)).resolves.toEqual({ state: 'error', directory: tmp, reason: 'Git failed (exit code 128).', checkedAt: 3 });
  });
});
