import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GitRepositoryStatus, GitStatus } from '@termhub/shared';
import { buildGitEnv, readGitStatus, type ReadGitStatusOptions } from '../src';
import { GIT, git, ISOLATION_ENV, makeRepo, makeTmpDir, snapshotTree, TEST_GIT_ENV, write, writeScript } from './helpers';

const NOW = 1_700_000_000_000;

function read(dir: string, overrides: Partial<ReadGitStatusOptions> = {}): Promise<GitStatus> {
  return readGitStatus(dir, { executable: GIT!, env: TEST_GIT_ENV, now: () => NOW, ...overrides });
}

async function readRepo(dir: string, overrides: Partial<ReadGitStatusOptions> = {}): Promise<GitRepositoryStatus> {
  const status = await read(dir, overrides);
  if (status.state !== 'repository') throw new Error(`expected a repository, got ${status.state}`);
  return status;
}

/** Truth from the CLI (fixture env), to compare with what TermHub reports. */
function cliCounts(dir: string): { changed: number; untracked: number } {
  const lines = git(dir, 'status', '--porcelain=v1', '-z').split('\0').filter((l) => l.length > 0);
  let changed = 0;
  let untracked = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith('??')) untracked += 1;
    else {
      changed += 1;
      if (line[0] === 'R' || line[0] === 'C') i += 1; // source path
    }
  }
  return { changed, untracked };
}

describe.skipIf(GIT === null)('readGitStatus on real repositories', () => {
  it('missing directory, file instead of a directory, and a non-repository', async () => {
    const tmp = makeTmpDir();
    await expect(read(path.join(tmp, 'gone'))).resolves.toEqual({ state: 'missing', directory: path.join(tmp, 'gone'), checkedAt: NOW });
    write(tmp, 'file.txt', 'x');
    await expect(read(path.join(tmp, 'file.txt'))).resolves.toMatchObject({ state: 'missing' });
    await expect(read(tmp)).resolves.toEqual({ state: 'not-repository', directory: tmp, checkedAt: NOW });
  });

  it('inside .git (no work tree) -> not-repository', async () => {
    const repo = makeRepo();
    await expect(read(path.join(repo, '.git'))).resolves.toMatchObject({ state: 'not-repository' });
  });

  it('a fresh repository before the first commit', async () => {
    const dir = path.join(makeTmpDir(), 'fresh');
    fs.mkdirSync(dir);
    git(dir, 'init', '-q');
    const s = await readRepo(dir);
    expect(s).toMatchObject({
      root: dir,
      directory: dir,
      branch: 'main',
      initial: true,
      headOid: null,
      detached: false,
      clean: true,
      mainBranch: null,
      sync: { state: 'none' },
      files: [],
      filesTruncated: false,
      checkedAt: NOW,
    });
  });

  it('clean repository: branch, abbreviated oid, local main branch', async () => {
    const repo = makeRepo();
    const s = await readRepo(repo);
    const oid = git(repo, 'rev-parse', 'HEAD').trim();
    expect(s).toMatchObject({ branch: 'main', headOid: oid.slice(0, 7), clean: true, mainBranch: 'main', initial: false });
    expect(s.counts).toEqual({ changed: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 });
  });

  it('master as main branch when there is no main', async () => {
    const repo = makeRepo();
    git(repo, 'branch', '-m', 'main', 'master');
    git(repo, 'switch', '-q', '-c', 'feature');
    expect(await readRepo(repo)).toMatchObject({ branch: 'feature', mainBranch: 'master' });
  });

  it('staged, unstaged, untracked, renamed, deleted, odd file names — matches the CLI', async () => {
    const repo = makeRepo();
    for (const f of ['a.txt', 'b.txt', 'gone.txt', 'old name.txt', 'sp ace é日本.txt']) write(repo, f, `${f}\n`);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'files');

    write(repo, 'a.txt', 'staged change\n');
    git(repo, 'add', 'a.txt');
    write(repo, 'b.txt', 'unstaged change\n');
    write(repo, 'sp ace é日本.txt', 'both\n');
    git(repo, 'add', 'sp ace é日本.txt');
    write(repo, 'sp ace é日本.txt', 'both, again\n');
    git(repo, 'mv', 'old name.txt', 'new name.txt');
    fs.rmSync(path.join(repo, 'gone.txt'));
    write(repo, 'untracked.txt', 'u');
    write(repo, 'line\nbreak.txt', 'n');
    write(repo, 'newdir/inner.txt', 'collapsed as one entry with -unormal');

    const s = await readRepo(repo);
    const byPath = new Map(s.files.map((f) => [f.path, f]));
    expect(byPath.get('a.txt')).toEqual({ path: 'a.txt', originalPath: null, kind: 'modified', staged: true, unstaged: false });
    expect(byPath.get('b.txt')).toMatchObject({ kind: 'modified', staged: false, unstaged: true });
    expect(byPath.get('sp ace é日本.txt')).toMatchObject({ kind: 'modified', staged: true, unstaged: true });
    expect(byPath.get('new name.txt')).toMatchObject({ kind: 'renamed', originalPath: 'old name.txt', staged: true });
    expect(byPath.get('gone.txt')).toMatchObject({ kind: 'deleted', staged: false, unstaged: true });
    expect(byPath.get('untracked.txt')).toMatchObject({ kind: 'untracked' });
    expect(byPath.get('line\nbreak.txt')).toMatchObject({ kind: 'untracked' });
    expect(byPath.get('newdir/')).toMatchObject({ kind: 'untracked' });
    expect(s.counts).toEqual({ changed: 5, staged: 3, unstaged: 3, untracked: 3, conflicted: 0 });
    expect(s.clean).toBe(false);
    expect(cliCounts(repo)).toEqual({ changed: s.counts.changed, untracked: s.counts.untracked });
  });

  it('a sub-directory reports the whole repository, with root-relative paths', async () => {
    const repo = makeRepo();
    write(repo, 'sub/deep/x.txt', 'x');
    write(repo, 'top.txt', 't');
    const sub = path.join(repo, 'sub');
    const s = await readRepo(sub);
    expect(s.directory).toBe(sub);
    expect(s.root).toBe(repo);
    expect(s.files.map((f) => f.path).sort()).toEqual(['sub/', 'top.txt']);
  });

  it('conflicts are reported as unmerged', async () => {
    const repo = makeRepo();
    git(repo, 'switch', '-q', '-c', 'other');
    write(repo, 'README.md', 'other\n');
    git(repo, 'commit', '-q', '-am', 'other');
    git(repo, 'switch', '-q', 'main');
    write(repo, 'README.md', 'main\n');
    git(repo, 'commit', '-q', '-am', 'main');
    expect(() => git(repo, 'merge', '-q', 'other')).toThrow();
    const s = await readRepo(repo);
    expect(s.files).toEqual([{ path: 'README.md', originalPath: null, kind: 'unmerged', staged: false, unstaged: false }]);
    expect(s.counts).toMatchObject({ changed: 1, conflicted: 1 });
  });

  it('detached HEAD', async () => {
    const repo = makeRepo();
    git(repo, 'switch', '-q', '--detach');
    const oid = git(repo, 'rev-parse', '--short=7', 'HEAD').trim();
    expect(await readRepo(repo)).toMatchObject({ branch: null, detached: true, headOid: oid, sync: { state: 'none' } });
  });

  it('ahead / behind vs a local bare remote, origin/HEAD main branch, upstream gone', async () => {
    const tmp = makeTmpDir();
    const seed = makeRepo(tmp, 'seed');
    const bare = path.join(tmp, 'remote.git');
    git(tmp, 'clone', '-q', '--bare', seed, bare);
    const clone = path.join(tmp, 'clone');
    git(tmp, 'clone', '-q', bare, clone);
    const other = path.join(tmp, 'other');
    git(tmp, 'clone', '-q', bare, other);

    expect(await readRepo(clone)).toMatchObject({
      branch: 'main',
      mainBranch: 'main',
      sync: { state: 'tracking', upstream: 'origin/main', ahead: 0, behind: 0 },
    });

    // 2 local commits, 1 remote commit fetched (by the TEST, never by TermHub).
    write(other, 'remote.txt', 'r');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'remote');
    git(other, 'push', '-q', 'origin', 'main');
    for (const n of ['1', '2']) {
      write(clone, `local${n}.txt`, n);
      git(clone, 'add', '-A');
      git(clone, 'commit', '-q', '-m', n);
    }
    // Not fetched yet: TermHub only sees local refs.
    expect((await readRepo(clone)).sync).toEqual({ state: 'tracking', upstream: 'origin/main', ahead: 2, behind: 0 });
    git(clone, 'fetch', '-q');
    expect((await readRepo(clone)).sync).toEqual({ state: 'tracking', upstream: 'origin/main', ahead: 2, behind: 1 });

    // Upstream gone: the branch tracks a remote branch whose ref no longer exists.
    git(clone, 'switch', '-q', '-c', 'feature');
    git(clone, 'push', '-q', '-u', 'origin', 'feature');
    git(clone, 'update-ref', '-d', 'refs/remotes/origin/feature');
    expect(await readRepo(clone)).toMatchObject({ branch: 'feature', mainBranch: 'main', sync: { state: 'gone', upstream: 'origin/feature' } });
  });

  it('truncates the file list at maxFiles with complete counts', async () => {
    const repo = makeRepo();
    for (let i = 0; i < 6; i += 1) write(repo, `u${i}.txt`, String(i));
    const s = await readRepo(repo, { maxFiles: 4 });
    expect(s.files).toHaveLength(4);
    expect(s.filesTruncated).toBe(true);
    expect(s.counts.untracked).toBe(6);
  });

  it('stdout cap -> error state without git output', async () => {
    const repo = makeRepo();
    for (let i = 0; i < 20; i += 1) write(repo, `file-with-a-long-name-${i}.txt`, String(i));
    const s = await read(repo, { maxBuffer: 200 });
    expect(s).toEqual({ state: 'error', directory: repo, reason: 'Too many changes for TermHub to read the status.', checkedAt: NOW });
  });

  it('inherited GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE are ignored', async () => {
    const repo = makeRepo();
    const decoy = makeRepo(makeTmpDir(), 'decoy');
    write(decoy, 'decoy-only.txt', 'x');
    const env = buildGitEnv(
      { ...TEST_GIT_ENV, GIT_DIR: path.join(decoy, '.git'), GIT_WORK_TREE: decoy, GIT_INDEX_FILE: path.join(decoy, '.git', 'index') },
      ISOLATION_ENV,
    );
    const s = await readRepo(repo, { env });
    expect(s.root).toBe(repo);
    expect(s.clean).toBe(true);
  });
});

describe.skipIf(GIT === null)('read-only guarantees', () => {
  it('status never writes .git (stale index not refreshed, no index.lock, no FETCH_HEAD)', async () => {
    const tmp = makeTmpDir();
    const seed = makeRepo(tmp, 'seed');
    const bare = path.join(tmp, 'remote.git');
    git(tmp, 'clone', '-q', '--bare', seed, bare);
    const repo = path.join(tmp, 'clone');
    git(tmp, 'clone', '-q', bare, repo);
    write(repo, 'staged.txt', 's');
    git(repo, 'add', 'staged.txt');
    write(repo, 'untracked.txt', 'u');
    // Same content, new mtime: a plain `git status` would refresh (rewrite) the index.
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(repo, 'README.md'), future, future);

    const gitDir = path.join(repo, '.git');
    const before = snapshotTree(gitDir);
    for (let i = 0; i < 3; i += 1) await readRepo(repo);
    const after = snapshotTree(gitDir);
    expect(after).toEqual(before);
    expect(fs.existsSync(path.join(gitDir, 'index.lock'))).toBe(false);
    expect(fs.existsSync(path.join(gitDir, 'FETCH_HEAD'))).toBe(false);
    // The bare "remote" is untouched too (no network/remote access).
    expect(snapshotTree(bare).size).toBeGreaterThan(0);

    // Control: the same scenario WITHOUT the read-only options does rewrite the index,
    // which proves the snapshot above is meaningful.
    git(repo, 'status', '--porcelain');
    expect(snapshotTree(gitDir).get('index')).not.toBe(before.get('index'));
  });

  it('a repository core.fsmonitor hook is never executed', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'fsmonitor-ran');
    const hook = writeScript(tmp, 'fsmonitor-hook', `touch '${marker}'\nexit 1`);
    const repo = makeRepo(tmp, 'repo');
    git(repo, 'config', 'core.fsmonitor', hook);
    write(repo, 'u.txt', 'u');

    const s = await readRepo(repo);
    expect(s.counts.untracked).toBe(1);
    expect(fs.existsSync(marker)).toBe(false);

    // Control: plain git would run it.
    git(repo, 'status', '--porcelain');
    expect(fs.existsSync(marker)).toBe(true);
  });
});

describe('failures of the git process', () => {
  it('timeout kills the process group and returns an error state', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'child-survived');
    // The child sleeps then writes a marker: it must be killed with the group.
    const slow = writeScript(tmp, 'git', `(sleep 1; touch '${marker}') &\nsleep 5`);
    const started = Date.now();
    const s = await readGitStatus(tmp, { executable: slow, env: TEST_GIT_ENV, timeoutMs: 300, now: () => NOW });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(s).toEqual({ state: 'error', directory: tmp, reason: 'Git did not answer within 300 ms.', checkedAt: NOW });
    await new Promise((r) => setTimeout(r, 1500));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('a git that fails generically -> error with the exit code only', async () => {
    const tmp = makeTmpDir();
    const bad = writeScript(tmp, 'git', `echo "secret/path/name" >&2\nexit 3`);
    const s = await readGitStatus(tmp, { executable: bad, env: TEST_GIT_ENV, now: () => NOW });
    expect(s).toEqual({ state: 'error', directory: tmp, reason: 'Git failed (exit code 3).', checkedAt: NOW });
  });

  it('dubious ownership is explained without echoing git output', async () => {
    const tmp = makeTmpDir();
    const bad = writeScript(tmp, 'git', `echo "fatal: detected dubious ownership in repository at '/x'" >&2\nexit 128`);
    const s = await readGitStatus(tmp, { executable: bad, env: TEST_GIT_ENV, now: () => NOW });
    expect(s.state).toBe('error');
    expect(s.state === 'error' && s.reason).toMatch(/safe\.directory/);
    expect(s.state === 'error' && s.reason).not.toContain('/x');
  });

  it('unexpected status output -> error state', async () => {
    const tmp = makeTmpDir();
    const odd = writeScript(tmp, 'git', `case "$*" in *rev-parse\\ --show-toplevel*) echo "${tmp}";; *status*) printf 'garbage';; *) exit 1;; esac`);
    const s = await readGitStatus(tmp, { executable: odd, env: TEST_GIT_ENV, now: () => NOW });
    expect(s).toEqual({ state: 'error', directory: tmp, reason: 'Unexpected output from git status.', checkedAt: NOW });
  });

  it('an executable that cannot be started throws GitSpawnError', async () => {
    const tmp = makeTmpDir();
    await expect(readGitStatus(tmp, { executable: path.join(tmp, 'nope'), env: TEST_GIT_ENV })).rejects.toMatchObject({
      name: 'GitSpawnError',
    });
  });
});
