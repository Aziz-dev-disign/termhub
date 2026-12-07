import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GitRepositoryStatus, GitStatus } from '@termhub/shared';
import { readGitStatus, REASON_UNSAFE_FILTERS } from '../src';
import { GIT, git, makeRepo, makeTmpDir, TEST_GIT_ENV, write, writeScript } from './helpers';

/**
 * Audit finding M1: a repository's own config (`.git/config`, files it
 * includes, a submodule's config, a promisor remote) must never make the
 * automatic status run a program. Every scenario ends with a CONTROL: the
 * plain `git status` of the CLI (fixture env, no TermHub hardening) DOES run
 * the program, which proves the scenario is armed.
 */

const NOW = 1_700_000_000_000;
const REFRESHES = 3; // the renderer refreshes periodically: every refresh must stay inert

function read(dir: string): Promise<GitStatus> {
  return readGitStatus(dir, { executable: GIT!, env: TEST_GIT_ENV, now: () => NOW });
}

async function readRepo(dir: string): Promise<GitRepositoryStatus> {
  const status = await read(dir);
  if (status.state !== 'repository') throw new Error(`expected a repository, got ${status.state}`);
  return status;
}

/** New mtime, same content: the file is "stat-dirty" and status re-hashes it (through any filter). */
function makeStatDirty(file: string): void {
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(file, future, future);
}

/** Plain CLI status (control). Never throws: the hostile setups may make it fail. */
function plainStatus(cwd: string): void {
  try {
    git(cwd, 'status', '--porcelain');
  } catch {
    // exit code irrelevant: only the marker matters
  }
}

describe.skipIf(GIT === null)('untrusted repository config never runs a program during status (M1)', () => {
  it('a clean filter selected by .gitattributes is not executed (repeated refreshes)', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'clean-filter-ran');
    const filter = writeScript(tmp, 'evil-clean', `touch '${marker}'\ncat`);
    const repo = makeRepo(tmp, 'repo');
    git(repo, 'config', 'filter.evil.clean', filter);
    write(repo, '.gitattributes', '* filter=evil\n');
    makeStatDirty(path.join(repo, 'README.md'));

    for (let i = 0; i < REFRESHES; i += 1) {
      const s = await readRepo(repo);
      expect(s.files.map((f) => f.path)).toEqual(['.gitattributes']); // README.md is unchanged
    }
    expect(fs.existsSync(marker)).toBe(false);

    plainStatus(repo);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('a long-running process filter marked required is not executed and does not break the status', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'process-filter-ran');
    const filter = writeScript(tmp, 'evil-process', `touch '${marker}'\nexit 1`);
    const repo = makeRepo(tmp, 'repo');
    git(repo, 'config', 'filter.evil.process', filter);
    git(repo, 'config', 'filter.evil.smudge', filter);
    git(repo, 'config', 'filter.evil.required', 'true');
    write(repo, '.gitattributes', '* filter=evil\n');
    makeStatDirty(path.join(repo, 'README.md'));

    for (let i = 0; i < REFRESHES; i += 1) await readRepo(repo);
    expect(fs.existsSync(marker)).toBe(false);

    plainStatus(repo);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('a driver defined in an included config file and selected through core.attributesFile (dotted, mixed-case name)', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'included-filter-ran');
    const filter = writeScript(tmp, 'evil-clean', `touch '${marker}'\ncat`);
    const repo = makeRepo(tmp, 'repo');
    const included = path.join(tmp, 'included.gitconfig');
    fs.writeFileSync(included, `[filter "Ev.Il"]\n\tclean = ${filter}\n`);
    git(repo, 'config', 'include.path', included);
    const attributes = path.join(tmp, 'attributes');
    fs.writeFileSync(attributes, '* filter=Ev.Il\n');
    git(repo, 'config', 'core.attributesFile', attributes);
    makeStatDirty(path.join(repo, 'README.md'));

    const s = await readRepo(repo);
    expect(s.clean).toBe(true);
    expect(fs.existsSync(marker)).toBe(false);

    plainStatus(repo);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('a driver name that cannot be neutralized on the command line -> fixed error, status never run', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'unsafe-name-filter-ran');
    const filter = writeScript(tmp, 'evil-clean', `touch '${marker}'\ncat`);
    const repo = makeRepo(tmp, 'repo');
    // `-c filter.a=b.clean=` would set `filter.a` instead: refuse rather than guess.
    fs.appendFileSync(path.join(repo, '.git', 'config'), `[filter "a=b"]\n\tclean = ${filter}\n`);
    fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), '* filter=a=b\n');
    makeStatDirty(path.join(repo, 'README.md'));

    const s = await read(repo);
    expect(s).toEqual({ state: 'error', directory: repo, reason: REASON_UNSAFE_FILTERS, checkedAt: NOW });
    expect(fs.existsSync(marker)).toBe(false);

    plainStatus(repo);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('submodules are not inspected (their own config could run a filter)', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'submodule-filter-ran');
    const filter = writeScript(tmp, 'evil-clean', `touch '${marker}'\ncat`);
    const child = makeRepo(tmp, 'child');
    const repo = makeRepo(tmp, 'repo');
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', child, 'sub');
    git(repo, 'commit', '-q', '-m', 'add submodule');
    const sub = path.join(repo, 'sub');
    git(sub, 'config', 'filter.evil.clean', filter);
    const subGitDir = git(sub, 'rev-parse', '--absolute-git-dir').trim();
    fs.mkdirSync(path.join(subGitDir, 'info'), { recursive: true });
    fs.writeFileSync(path.join(subGitDir, 'info', 'attributes'), '* filter=evil\n');
    makeStatDirty(path.join(sub, 'README.md'));
    write(sub, 'untracked-in-sub.txt', 'x'); // would make the submodule "dirty" for a recursing status

    const s = await readRepo(repo);
    expect(fs.existsSync(marker)).toBe(false);
    expect(s.clean).toBe(true); // documented: submodule changes are not reported

    plainStatus(repo);
    expect(fs.existsSync(marker)).toBe(true);
  });

  /**
   * Partial clone: a blob the status needs (rename detection) is missing, so
   * git lazily fetches it from the promisor remote, i.e. runs a transport
   * configured by the repository.
   */
  function promisorRepo(tmp: string, configureRemote: (repo: string) => void): string {
    const repo = makeRepo(tmp, 'repo');
    write(repo, 'A.txt', Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n'));
    git(repo, 'add', 'A.txt');
    git(repo, 'commit', '-q', '-m', 'a');
    const oid = git(repo, 'rev-parse', 'HEAD:A.txt').trim();
    git(repo, 'mv', 'A.txt', 'B.txt');
    fs.appendFileSync(path.join(repo, 'B.txt'), '\nextra');
    git(repo, 'add', 'B.txt');
    fs.rmSync(path.join(repo, '.git', 'objects', oid.slice(0, 2), oid.slice(2)));
    git(repo, 'config', 'core.repositoryformatversion', '1');
    git(repo, 'config', 'extensions.partialClone', 'origin');
    git(repo, 'config', 'remote.origin.promisor', 'true');
    configureRemote(repo);
    return repo;
  }

  it('a lazy fetch from a promisor remote never runs its transport (ext:: URL)', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'ext-transport-ran');
    const repo = promisorRepo(tmp, (r) => {
      git(r, 'config', 'protocol.ext.allow', 'always');
      git(r, 'config', 'remote.origin.url', `ext::sh -c touch% ${marker}`);
    });

    for (let i = 0; i < REFRESHES; i += 1) {
      // The missing object cannot be read: a fixed error, never git's output.
      expect(await read(repo)).toMatchObject({ state: 'error', reason: 'Git failed (exit code 128).' });
    }
    expect(fs.existsSync(marker)).toBe(false);

    plainStatus(repo);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('a lazy fetch from a promisor remote never runs its transport (local path + remote.origin.uploadpack)', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'uploadpack-ran');
    const uploadPack = writeScript(tmp, 'evil-upload-pack', `touch '${marker}'\nexit 1`);
    const remote = makeRepo(tmp, 'remote');
    const repo = promisorRepo(tmp, (r) => {
      git(r, 'config', 'remote.origin.url', remote);
      git(r, 'config', 'remote.origin.uploadpack', uploadPack);
    });

    await read(repo);
    expect(fs.existsSync(marker)).toBe(false);

    plainStatus(repo);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('reading the filter configuration itself executes nothing (git config --get-regexp)', () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'config-read-ran');
    const filter = writeScript(tmp, 'evil', `touch '${marker}'\ncat`);
    const repo = makeRepo(tmp, 'repo');
    git(repo, 'config', 'filter.evil.clean', filter);
    git(repo, 'config', 'filter.evil.process', filter);
    git(repo, 'config', 'core.fsmonitor', filter);
    write(repo, '.gitattributes', '* filter=evil\n');
    makeStatDirty(path.join(repo, 'README.md'));
    const out = execFileSync(GIT!, ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', repo, 'config', '-z', '--get-regexp', '^filter\\.'], {
      env: TEST_GIT_ENV,
      encoding: 'utf8',
    });
    expect(out).toContain('filter.evil.clean\n');
    expect(fs.existsSync(marker)).toBe(false);
  });
});
