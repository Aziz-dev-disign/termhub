import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DiffLine } from '@termhub/shared';
import {
  buildGitEnv,
  numstatCommand,
  patchCommand,
  readChanges,
  readFileDiff,
  REASON_UNSAFE_CHANGES_CONFIG,
  safeDiffArgs,
  type ChangesScan,
  type FileDiffResult,
  type ScannedEntry,
} from '../src';
import { GIT, git, ISOLATION_ENV, makeRepo, makeTmpDir, TEST_GIT_ENV, write, writeScript } from './helpers';

/**
 * Plan §6.3: a hostile repository (its own .git/config, files it includes,
 * attributes, a submodule, a promisor remote) must never make the Changes
 * Explorer run a program. Each scenario arms a marker-file script, runs the
 * listing (status + both numstats) and the diff of EVERY entry several times,
 * checks the marker is absent, then runs a CONTROL (plain git, no TermHub
 * hardening) that DOES create the marker, proving the scenario is armed.
 */

const NOW = 1_700_000_000_000;
const ROUNDS = 2;

type Repository = Extract<ChangesScan, { state: 'repository' }>;

function options(env: Readonly<Record<string, string>> = TEST_GIT_ENV) {
  return { executable: GIT ?? '/nonexistent', env, now: () => NOW };
}

/** Lists, then diffs every entry; returns the last listing and every diff. */
async function exploreAll(
  repo: string,
  env?: Readonly<Record<string, string>>,
): Promise<{ scan: ChangesScan; diffs: Array<{ entry: ScannedEntry; diff: FileDiffResult }> }> {
  let scan: ChangesScan = { state: 'cancelled', checkedAt: 0 };
  let diffs: Array<{ entry: ScannedEntry; diff: FileDiffResult }> = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    scan = await readChanges(repo, options(env));
    diffs = [];
    if (scan.state !== 'repository') continue;
    for (const entry of scan.entries) {
      diffs.push({ entry, diff: await readFileDiff(entry, { ...options(env), root: scan.root, headOid: scan.headOid }) });
    }
  }
  return { scan, diffs };
}

function repository(scan: ChangesScan): Repository {
  if (scan.state !== 'repository') throw new Error(`expected a repository, got ${JSON.stringify(scan)}`);
  return scan;
}

/** New mtime, same content: "stat-dirty" (git re-hashes it, through any clean filter). */
function makeStatDirty(file: string): void {
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(file, future, future);
}

/** A repository with an entry in every area (staged + unstaged on one file, staged add, untracked) and a stat-dirty file. */
function armedRepo(tmp: string, name = 'repo'): string {
  const repo = makeRepo(tmp, name);
  write(repo, 'tracked.txt', 'one\n');
  git(repo, 'add', 'tracked.txt');
  git(repo, 'commit', '-q', '-m', 'tracked');
  write(repo, 'tracked.txt', 'one\ntwo\n');
  git(repo, 'add', 'tracked.txt');
  write(repo, 'tracked.txt', 'one\ntwo\nthree\n');
  write(repo, 'staged-new.txt', 'new\n');
  git(repo, 'add', 'staged-new.txt');
  write(repo, 'untracked.txt', 'u\n');
  makeStatDirty(path.join(repo, 'README.md'));
  return repo;
}

/** Plain CLI command (control). Never throws: only the marker matters. */
function plain(cwd: string, ...args: string[]): void {
  try {
    git(cwd, ...args);
  } catch {
    // exit code irrelevant
  }
}

const signs = (d: FileDiffResult): string[] =>
  d.kind === 'text' ? d.hunks.flatMap((h) => h.lines.map((l: DiffLine) => (l.t === '\\' ? '\\' : `${l.t}${l.text}`))) : [d.kind];

/** The expected, driver-free diffs of armedRepo (tracked.txt staged / unstaged, staged-new.txt). */
function expectArmedDiffs(diffs: Array<{ entry: ScannedEntry; diff: FileDiffResult }>): void {
  const get = (area: string, file: string): string[] => {
    const found = diffs.find((d) => d.entry.area === area && d.entry.path === file);
    if (!found) throw new Error(`missing ${area} ${file}`);
    return signs(found.diff);
  };
  expect(get('staged', 'tracked.txt')).toEqual([' one', '+two']);
  expect(get('unstaged', 'tracked.txt')).toEqual([' one', ' two', '+three']);
  expect(get('staged', 'staged-new.txt')).toEqual(['+new']);
  expect(get('untracked', 'untracked.txt')).toEqual(['+u']);
}

describe.skipIf(GIT === null)('a hostile repository never runs a program during exploration (plan §6.3)', () => {
  it('1. diff.external is never run', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'external-diff-ran');
    const evil = writeScript(tmp, 'evil-diff', `touch '${marker}'`);
    const repo = armedRepo(tmp);
    git(repo, 'config', 'diff.external', evil);

    const { scan, diffs } = await exploreAll(repo);
    expect(repository(scan).lineCounts).toBe('complete');
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);

    plain(repo, 'diff');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('2. GIT_EXTERNAL_DIFF in the base environment is dropped', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'env-external-diff-ran');
    const evil = writeScript(tmp, 'evil-diff', `touch '${marker}'`);
    const repo = armedRepo(tmp);
    const env = buildGitEnv({ ...TEST_GIT_ENV, GIT_EXTERNAL_DIFF: evil }, ISOLATION_ENV);
    expect(env.GIT_EXTERNAL_DIFF).toBeUndefined();

    const { diffs } = await exploreAll(repo, env);
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);

    execFileSync(GIT!, ['-C', repo, 'diff'], { env: { ...TEST_GIT_ENV, GIT_EXTERNAL_DIFF: evil } });
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('3. .gitattributes `* diff=evil` + diff.evil.command is never run', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'driver-command-ran');
    const evil = writeScript(tmp, 'evil-diff', `touch '${marker}'`);
    const repo = armedRepo(tmp);
    git(repo, 'config', 'diff.evil.command', evil);
    write(repo, '.gitattributes', '* diff=evil\n');

    const { diffs } = await exploreAll(repo);
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);

    plain(repo, 'diff');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('4. diff.evil.textconv (+ cachetextconv) is never run, staged or unstaged, diff or numstat', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'textconv-ran');
    const evil = writeScript(tmp, 'evil-textconv', `touch '${marker}'\ncat "$1"`);
    const repo = armedRepo(tmp);
    git(repo, 'config', 'diff.evil.textconv', evil);
    git(repo, 'config', 'diff.evil.cachetextconv', 'true');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), '* diff=evil\n');

    const { scan, diffs } = await exploreAll(repo);
    expect(repository(scan).entries.find((e) => e.area === 'unstaged')?.lines).toEqual({ added: 1, deleted: 0 });
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);
    // cachetextconv would have written a notes ref.
    expect(fs.existsSync(path.join(repo, '.git', 'refs', 'notes'))).toBe(false);

    plain(repo, 'diff', '--cached');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('5. filter clean / smudge / process (required) on a stat-dirty file: never run during diff and numstat', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'filter-ran');
    const evil = writeScript(tmp, 'evil-filter', `touch '${marker}'\ncat`);
    const repo = armedRepo(tmp);
    for (const key of ['clean', 'smudge', 'process']) git(repo, 'config', `filter.evil.${key}`, evil);
    git(repo, 'config', 'filter.evil.required', 'true');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), '* filter=evil\n');

    const { scan, diffs } = await exploreAll(repo);
    expect(repository(scan).lineCounts).toBe('complete');
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);

    plain(repo, 'diff');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('6. drivers from include.path and core.attributesFile (dotted, mixed-case names)', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'included-driver-ran');
    const evil = writeScript(tmp, 'evil', `touch '${marker}'\ncat "$1" 2>/dev/null || cat`);
    const repo = armedRepo(tmp);
    const included = path.join(tmp, 'included.gitconfig');
    fs.writeFileSync(
      included,
      `[diff "Ev.Il"]\n\tcommand = ${evil}\n\ttextconv = ${evil}\n[filter "Fi.Lt"]\n\tclean = ${evil}\n\tprocess = ${evil}\n\trequired = true\n`,
    );
    git(repo, 'config', 'include.path', included);
    const attributes = path.join(tmp, 'attributes');
    fs.writeFileSync(attributes, '* diff=Ev.Il filter=Fi.Lt\n');
    git(repo, 'config', 'core.attributesFile', attributes);

    const { diffs } = await exploreAll(repo);
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);

    plain(repo, 'diff');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('7. core.fsmonitor is never run', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'fsmonitor-ran');
    const hook = writeScript(tmp, 'fsmonitor-hook', `touch '${marker}'\nexit 1`);
    const repo = armedRepo(tmp);
    git(repo, 'config', 'core.fsmonitor', hook);

    const { diffs } = await exploreAll(repo);
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);

    plain(repo, 'diff');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('8. core.pager / pager.diff are never run (no TTY, GIT_PAGER=cat)', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'pager-ran');
    const pager = writeScript(tmp, 'evil-pager', `touch '${marker}'\ncat`);
    const repo = armedRepo(tmp);
    git(repo, 'config', 'core.pager', pager);
    git(repo, 'config', 'pager.diff', pager);
    git(repo, 'config', 'pager.status', pager);

    const { diffs } = await exploreAll(repo);
    expectArmedDiffs(diffs);
    expect(fs.existsSync(marker)).toBe(false);

    // Control: with a terminal (script(1) allocates a pty) plain git pages through it.
    try {
      execFileSync('/usr/bin/script', ['-q', '/dev/null', GIT!, '-C', repo, 'diff'], {
        env: { PATH: '/usr/bin:/bin', HOME: tmp, TERM: 'dumb', ...ISOLATION_ENV },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10_000,
      });
    } catch {
      // only the marker matters
    }
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('9. core.hooksPath with every hook: none is run', async () => {
    const tmp = makeTmpDir();
    const markers = path.join(tmp, 'markers');
    fs.mkdirSync(markers);
    const hooks = path.join(tmp, 'hooks');
    fs.mkdirSync(hooks);
    const names = [
      'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
      'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update',
      'proc-receive', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc',
      'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'p4-changelist', 'p4-prepare-changelist',
      'p4-post-changelist', 'p4-pre-submit', 'post-index-change',
    ];
    for (const name of names) writeScript(hooks, name, `touch '${path.join(markers, name)}'`);
    const repo = armedRepo(tmp);
    git(repo, 'config', 'core.hooksPath', hooks);

    const { diffs } = await exploreAll(repo);
    expectArmedDiffs(diffs);
    expect(fs.readdirSync(markers)).toEqual([]);

    plain(repo, 'commit', '-q', '-m', 'control');
    expect(fs.readdirSync(markers)).toContain('pre-commit');
  });

  /** Partial clone whose rename source blob is missing (a lazy fetch would run the remote's transport). */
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

  const MISSING_BLOB_ENTRY: ScannedEntry = {
    area: 'staged',
    kind: 'renamed',
    path: 'B.txt',
    originalPath: 'A.txt',
    conflict: null,
    lines: null,
    binary: null,
    fingerprint: 's:x',
  };

  for (const variant of ['ext:: URL', 'remote.origin.uploadpack'] as const) {
    it(`10. partial clone, missing blob: no transport is run (${variant}); error state, not a crash`, async () => {
      const tmp = makeTmpDir();
      const marker = path.join(tmp, 'transport-ran');
      const repo = promisorRepo(tmp, (r) => {
        if (variant === 'ext:: URL') {
          git(r, 'config', 'protocol.ext.allow', 'always');
          git(r, 'config', 'remote.origin.url', `ext::sh -c touch% ${marker}`);
        } else {
          git(r, 'config', 'remote.origin.url', makeRepo(tmp, 'remote'));
          git(r, 'config', 'remote.origin.uploadpack', writeScript(tmp, 'evil-upload-pack', `touch '${marker}'\nexit 1`));
        }
      });

      for (let i = 0; i < ROUNDS; i += 1) {
        expect(await readChanges(repo, options())).toMatchObject({ state: 'error', reason: 'Git failed (exit code 128).' });
        const d = await readFileDiff(MISSING_BLOB_ENTRY, { ...options(), root: repo, headOid: null });
        expect(d.kind).toBe('error');
      }
      expect(fs.existsSync(marker)).toBe(false);

      plain(repo, 'status', '--porcelain');
      expect(fs.existsSync(marker)).toBe(true);
    });
  }

  it('11. a submodule whose own config defines hostile drivers is not inspected', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'submodule-driver-ran');
    const evil = writeScript(tmp, 'evil', `touch '${marker}'\ncat "$1" 2>/dev/null || cat`);
    const child = makeRepo(tmp, 'child');
    const repo = armedRepo(tmp);
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', child, 'sub');
    git(repo, 'commit', '-q', '-m', 'add submodule');
    const sub = path.join(repo, 'sub');
    git(sub, 'config', 'filter.evil.clean', evil);
    git(sub, 'config', 'diff.evil.textconv', evil);
    git(sub, 'config', 'diff.evil.command', evil);
    const subGitDir = git(sub, 'rev-parse', '--absolute-git-dir').trim();
    fs.mkdirSync(path.join(subGitDir, 'info'), { recursive: true });
    fs.writeFileSync(path.join(subGitDir, 'info', 'attributes'), '* filter=evil diff=evil\n');
    makeStatDirty(path.join(sub, 'README.md'));
    write(sub, 'untracked-in-sub.txt', 'x'); // a recursing status / diff would inspect the submodule

    const { scan } = await exploreAll(repo);
    expect(repository(scan).entries.some((e) => e.path === 'sub')).toBe(false); // documented: submodules ignored
    expect(fs.existsSync(marker)).toBe(false);

    plain(repo, 'status', '--porcelain');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('12. a diff driver name that cannot be neutralized -> fixed error; neither status nor diff is run', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'unsafe-driver-ran');
    const evil = writeScript(tmp, 'evil', `touch '${marker}'\ncat "$1"`);
    const repo = armedRepo(tmp);
    fs.appendFileSync(path.join(repo, '.git', 'config'), `[diff "a=b"]\n\tcommand = ${evil}\n\ttextconv = ${evil}\n`);
    fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), '* diff=a=b\n');
    const log = path.join(tmp, 'argv-log');
    fs.mkdirSync(log);
    const wrapper = writeScript(tmp, 'git', `f=$(mktemp '${log}/inv.XXXXXX')\nprintf '%s\\0' "$@" > "$f"\nexec '${GIT}' "$@"`);
    const opts = { ...options(), executable: wrapper };

    expect(await readChanges(repo, opts)).toEqual({ state: 'error', reason: REASON_UNSAFE_CHANGES_CONFIG, checkedAt: NOW });
    const entry: ScannedEntry = { ...MISSING_BLOB_ENTRY, kind: 'modified', path: 'tracked.txt', originalPath: null };
    expect(await readFileDiff(entry, { ...opts, root: repo, headOid: null })).toEqual({
      kind: 'error',
      reason: REASON_UNSAFE_CHANGES_CONFIG,
      fingerprint: entry.fingerprint,
    });
    const subcommands = fs.readdirSync(log).map((f) => {
      const argv = fs.readFileSync(path.join(log, f), 'utf8').split('\0');
      let index = argv.indexOf('--literal-pathspecs') + 1;
      while (argv[index] === '-c') index += 2;
      return argv[index];
    });
    expect(new Set(subcommands)).toEqual(new Set(['rev-parse', 'config']));
    expect(fs.existsSync(marker)).toBe(false);

    plain(repo, 'diff');
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('13. configuration that changes the output format (no execution) is still parsed correctly', async () => {
    const tmp = makeTmpDir();
    const repo = armedRepo(tmp);
    write(repo, 'ünï cødé.txt', 'a\n\nb\n');
    git(repo, 'add', 'ünï cødé.txt');
    git(repo, 'commit', '-q', '-m', 'unicode', '--', 'ünï cødé.txt'); // only this path: the armed entries stay staged
    write(repo, 'ünï cødé.txt', 'a\n\nB\n');
    write(repo, 'sub/dir/deep.txt', 'deep\n');
    for (const [key, value] of [
      ['diff.noprefix', 'true'],
      ['diff.mnemonicPrefix', 'true'],
      ['diff.srcPrefix', 'SRC/'],
      ['diff.dstPrefix', 'DST/'],
      ['color.ui', 'always'],
      ['color.diff', 'always'],
      ['diff.relative', 'true'],
      ['core.quotePath', 'true'],
      ['diff.suppressBlankEmpty', 'true'],
      ['diff.context', '0'],
      ['diff.interHunkContext', '50'],
      ['diff.renames', 'false'],
      ['diff.algorithm', 'patience'],
      ['status.relativePaths', 'true'],
      ['status.showUntrackedFiles', 'no'],
      ['core.autocrlf', 'true'],
    ]) {
      git(repo, 'config', key!, value!);
    }

    const { scan, diffs } = await exploreAll(path.join(repo, 'sub'));
    const s = repository(scan);
    expect(s.root).toBe(repo);
    expect(s.entries.map((e) => `${e.area}:${e.path}`)).toEqual([
      'staged:staged-new.txt',
      'staged:tracked.txt',
      'unstaged:tracked.txt',
      'unstaged:ünï cødé.txt',
      'untracked:sub/dir/deep.txt',
      'untracked:untracked.txt',
    ]);
    expect(s.lineCounts).toBe('complete');
    expectArmedDiffs(diffs);
    const unicode = diffs.find((d) => d.entry.path === 'ünï cødé.txt');
    // --unified=3 wins over diff.context; the empty context line is a context line.
    expect(unicode && signs(unicode.diff)).toEqual([' a', ' ', '-b', '+B']);
  });

  describe('14. counter-controls: without the hardening the markers ARE created (tests 1-4 are sensitive)', () => {
    function rawGit(repo: string, args: string[]): void {
      try {
        execFileSync(GIT!, args, { env: TEST_GIT_ENV, cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch {
        // only the marker matters
      }
    }
    /** TermHub's argv with some safety flags removed. */
    const without = (command: string[], removed: string[]): string[] => command.filter((arg) => !removed.includes(arg));

    it('diff.external and diff.<drv>.command run without --no-ext-diff', () => {
      const tmp = makeTmpDir();
      const marker = path.join(tmp, 'ran');
      const evil = writeScript(tmp, 'evil', `touch '${marker}'`);
      const repo = armedRepo(tmp);
      git(repo, 'config', 'diff.external', evil);
      rawGit(repo, safeDiffArgs({ root: repo, filters: [], diffDrivers: [] }, without(patchCommand(false), ['--no-ext-diff']), ['tracked.txt']));
      expect(fs.existsSync(marker)).toBe(true);
    });

    // (git 2.50 never runs textconv for --numstat; TermHub still passes --no-textconv there.)
    it('textconv runs without --no-textconv (staged and unstaged patch)', () => {
      for (const command of [patchCommand(true), patchCommand(false)]) {
        const tmp = makeTmpDir();
        const marker = path.join(tmp, 'ran');
        const evil = writeScript(tmp, 'evil', `touch '${marker}'\ncat "$1"`);
        const repo = armedRepo(tmp);
        git(repo, 'config', 'diff.evil.textconv', evil);
        fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), '* diff=evil\n');
        rawGit(repo, safeDiffArgs({ root: repo, filters: [], diffDrivers: [] }, without(command, ['--no-textconv'])));
        expect(fs.existsSync(marker)).toBe(true);
      }
    });

    it('A8: the empty driver values are accepted; without the flags git fails closed instead of running the driver', () => {
      const tmp = makeTmpDir();
      const marker = path.join(tmp, 'ran');
      const evil = writeScript(tmp, 'evil', `touch '${marker}'\ncat "$1"`);
      const repo = armedRepo(tmp);
      git(repo, 'config', 'diff.evil.command', evil);
      git(repo, 'config', 'diff.evil.textconv', evil);
      fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), '* diff=evil\n');
      const context = { root: repo, filters: [], diffDrivers: ['evil'] };

      // With every flag: exit 0, normal output.
      const ok = execFileSync(GIT!, safeDiffArgs(context, patchCommand(false), ['tracked.txt']), { env: TEST_GIT_ENV, encoding: 'utf8' });
      expect(ok).toContain('+three');
      expect(execFileSync(GIT!, safeDiffArgs(context, numstatCommand(true)), { env: TEST_GIT_ENV, encoding: 'utf8' })).toContain('tracked.txt');
      // Without them: the neutralized driver is "" -> git refuses (exit 128), nothing is run.
      expect(() =>
        execFileSync(GIT!, safeDiffArgs(context, without(patchCommand(false), ['--no-ext-diff', '--no-textconv']), ['tracked.txt']), {
          env: TEST_GIT_ENV,
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      ).toThrow();
      expect(fs.existsSync(marker)).toBe(false);
      // Control: without the neutralization either, the driver runs.
      rawGit(repo, safeDiffArgs({ ...context, diffDrivers: [] }, without(patchCommand(false), ['--no-ext-diff', '--no-textconv']), ['tracked.txt']));
      expect(fs.existsSync(marker)).toBe(true);
    });
  });
});
