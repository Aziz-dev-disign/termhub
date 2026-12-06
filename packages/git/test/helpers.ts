import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { buildGitEnv, locateGit } from '../src';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

/** Fresh temp directory (realpath'd: /var -> /private/var on macOS), removed after the test. */
export function makeTmpDir(prefix = 'termhub-git-test-'): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes an executable /bin/sh script `<dir>/<name>` and returns its path. */
export function writeScript(dir: string, name: string, body: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  return file;
}

/** A HOME that contains nothing: the user's ~/.gitconfig is never read. */
const ISOLATED_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'termhub-git-home-')));
process.on('exit', () => fs.rmSync(ISOLATED_HOME, { recursive: true, force: true }));

/**
 * Isolation applied to EVERY git call of the tests (fixture setup and the code
 * under test): no global / system config, empty HOME, fixed identity.
 */
export const ISOLATION_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

const BASE_ENV: Record<string, string> = {
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  HOME: ISOLATED_HOME,
  XDG_CONFIG_HOME: path.join(ISOLATED_HOME, '.config'),
};

/** Environment for the code under test (sanitized like production, plus the isolation). */
export const TEST_GIT_ENV = buildGitEnv(BASE_ENV, ISOLATION_ENV);

/** The git executable used by the tests (null when git is not available on this machine). */
export const GIT_LOCATION = await locateGit({ pathDirs: ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'], env: TEST_GIT_ENV });
export const GIT: string | null = GIT_LOCATION.ok ? GIT_LOCATION.executable : null;

const FIXTURE_ENV: Record<string, string> = {
  ...BASE_ENV,
  ...ISOLATION_ENV,
  LC_ALL: 'C',
  GIT_AUTHOR_NAME: 'TermHub Test',
  GIT_AUTHOR_EMAIL: 'test@termhub.invalid',
  GIT_COMMITTER_NAME: 'TermHub Test',
  GIT_COMMITTER_EMAIL: 'test@termhub.invalid',
};

/** Fixture setup only (writes the TEMP repository). argv, never a shell. */
export function git(cwd: string, ...args: string[]): string {
  if (!GIT) throw new Error('git is not available');
  return execFileSync(GIT, ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: FIXTURE_ENV,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** New repository with one commit (`README.md`), on branch main. */
export function makeRepo(parent = makeTmpDir(), name = 'repo'): string {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'README.md'), 'hello\n');
  git(dir, 'add', 'README.md');
  git(dir, 'commit', '-q', '-m', 'initial');
  return dir;
}

export function write(dir: string, file: string, content: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
}

/** path -> "size:mtimeMs" for every file under `dir` (recursive). */
export function snapshotTree(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const info = fs.lstatSync(full);
        out.set(path.relative(dir, full), `${info.size}:${info.mtimeMs}`);
      }
    }
  };
  walk(dir);
  return out;
}
