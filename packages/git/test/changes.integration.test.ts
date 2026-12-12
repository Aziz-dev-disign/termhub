import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DiffLine } from '@termhub/shared';
import { MAX_DIFF_FILE_BYTES, MAX_DIFF_LINE_CHARS, MAX_DIFF_LINES } from '@termhub/shared/constants';
import {
  numstatCommand,
  readChanges,
  readFileDiff,
  readUntrackedFile,
  REASON_OUTSIDE,
  resolveRevealPath,
  type ChangesScan,
  type FileDiffResult,
  type ReadFileDiffInternalOptions,
  type ScannedEntry,
} from '../src';
import { GIT, git, makeRepo, makeTmpDir, snapshotTree, TEST_GIT_ENV, write, writeScript } from './helpers';

const NOW = 1_700_000_000_000;
const OPTIONS = { executable: GIT ?? '/nonexistent', env: TEST_GIT_ENV, now: () => NOW };

type Repository = Extract<ChangesScan, { state: 'repository' }>;
type TextDiff = Extract<FileDiffResult, { kind: 'text' }>;

async function scan(dir: string, extra: Partial<Parameters<typeof readChanges>[1]> = {}): Promise<Repository> {
  const result = await readChanges(dir, { ...OPTIONS, ...extra });
  if (result.state !== 'repository') throw new Error(`expected a repository, got ${JSON.stringify(result)}`);
  return result;
}

function find(s: Repository, area: ScannedEntry['area'], file: string): ScannedEntry {
  const entry = s.entries.find((e) => e.area === area && e.path === file);
  if (!entry) throw new Error(`no ${area} entry for ${JSON.stringify(file)} in ${JSON.stringify(s.entries.map((e) => [e.area, e.path]))}`);
  return entry;
}

function diff(s: Repository, entry: ScannedEntry, extra: Partial<ReadFileDiffInternalOptions> = {}): Promise<FileDiffResult> {
  return readFileDiff(entry, { ...OPTIONS, root: s.root, headOid: s.headOid, ...extra });
}

async function textDiff(s: Repository, entry: ScannedEntry): Promise<TextDiff> {
  const result = await diff(s, entry);
  if (result.kind !== 'text') throw new Error(`expected a text diff, got ${JSON.stringify(result)}`);
  return result;
}

const signs = (d: TextDiff): string[] =>
  d.hunks.flatMap((h) => h.lines.map((l: DiffLine) => (l.t === '\\' ? '\\' : `${l.t}${l.text}`)));

describe.skipIf(GIT === null)('readChanges / readFileDiff (real git)', () => {
  it('clean repository', async () => {
    const repo = makeRepo();
    const s = await scan(repo);
    expect(s).toMatchObject({
      state: 'repository',
      root: repo,
      branch: 'main',
      detached: false,
      initial: false,
      entries: [],
      counts: { conflicted: 0, staged: 0, unstaged: 0, untracked: 0 },
      totals: { added: 0, deleted: 0 },
      lineCounts: 'complete',
      truncated: false,
      checkedAt: NOW,
    });
    expect(s.headOid).toMatch(/^[0-9a-f]{7}$/);
  });

  it('from a subdirectory: root is the top level, paths relative to it', async () => {
    const repo = makeRepo();
    write(repo, 'sub/dir/x.txt', 'x\n');
    const s = await scan(path.join(repo, 'sub'));
    expect(s.root).toBe(repo);
    expect(s.entries.map((e) => e.path)).toEqual(['sub/dir/x.txt']);
  });

  it('MM on one file -> two entries with their own lines, base and diff', async () => {
    const repo = makeRepo();
    write(repo, 'README.md', 'hello\nstaged\n');
    git(repo, 'add', 'README.md');
    write(repo, 'README.md', 'hello\nstaged\nunstaged 1\nunstaged 2\n');
    const s = await scan(repo);
    expect(s.entries.map((e) => [e.area, e.kind, e.path, e.lines])).toEqual([
      ['staged', 'modified', 'README.md', { added: 1, deleted: 0 }],
      ['unstaged', 'modified', 'README.md', { added: 2, deleted: 0 }],
    ]);
    expect(s.counts).toEqual({ conflicted: 0, staged: 1, unstaged: 1, untracked: 0 });
    expect(s.totals).toEqual({ added: 3, deleted: 0 });

    const staged = await textDiff(s, find(s, 'staged', 'README.md'));
    expect(staged.base).toEqual({ kind: 'index-vs-head', headOid: s.headOid });
    expect(signs(staged)).toEqual([' hello', '+staged']);
    expect(staged.fingerprint).toBe(find(s, 'staged', 'README.md').fingerprint);

    const unstaged = await textDiff(s, find(s, 'unstaged', 'README.md'));
    expect(unstaged.base).toEqual({ kind: 'worktree-vs-index' });
    expect(signs(unstaged)).toEqual([' hello', ' staged', '+unstaged 1', '+unstaged 2']);
  });

  it('added, deleted (staged and unstaged), staged rename (diff through both paths), copy', async () => {
    const repo = makeRepo();
    const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n') + '\n';
    write(repo, 'old.txt', body);
    write(repo, 'gone-staged.txt', 'a\nb\n');
    write(repo, 'gone-unstaged.txt', 'c\n');
    write(repo, 'orig.txt', body.replace('line 0', 'copy source'));
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'files');
    git(repo, 'config', 'status.renames', 'copies');

    write(repo, 'new.txt', 'brand new\n');
    git(repo, 'add', 'new.txt');
    git(repo, 'rm', '-q', 'gone-staged.txt');
    fs.rmSync(path.join(repo, 'gone-unstaged.txt'));
    git(repo, 'mv', 'old.txt', 'renamed.txt');
    write(repo, 'renamed.txt', body.replace('line 5', 'line FIVE'));
    git(repo, 'add', 'renamed.txt');
    // Copy: the source is modified in the same change set, the copy is new.
    fs.copyFileSync(path.join(repo, 'orig.txt'), path.join(repo, 'copied.txt'));
    write(repo, 'orig.txt', `${body.replace('line 0', 'copy source')}tail\n`);
    git(repo, 'add', 'copied.txt', 'orig.txt');

    const s = await scan(repo);
    const added = find(s, 'staged', 'new.txt');
    expect(added).toMatchObject({ kind: 'added', lines: { added: 1, deleted: 0 }, binary: false });
    expect(signs(await textDiff(s, added))).toEqual(['+brand new']);

    const deletedStaged = find(s, 'staged', 'gone-staged.txt');
    expect(deletedStaged).toMatchObject({ kind: 'deleted', lines: { added: 0, deleted: 2 } });
    expect(signs(await textDiff(s, deletedStaged))).toEqual(['-a', '-b']);

    const deletedUnstaged = find(s, 'unstaged', 'gone-unstaged.txt');
    expect(deletedUnstaged).toMatchObject({ kind: 'deleted', lines: { added: 0, deleted: 1 } });
    expect(deletedUnstaged.fingerprint.endsWith('|missing')).toBe(true);
    expect(signs(await textDiff(s, deletedUnstaged))).toEqual(['-c']);

    const renamed = find(s, 'staged', 'renamed.txt');
    expect(renamed).toMatchObject({ kind: 'renamed', originalPath: 'old.txt', lines: { added: 1, deleted: 1 } });
    const renameDiff = signs(await textDiff(s, renamed));
    // Through both paths: one changed line, not a whole-file addition.
    expect(renameDiff.filter((l) => l.startsWith('+'))).toEqual(['+line FIVE']);
    expect(renameDiff.filter((l) => l.startsWith('-'))).toEqual(['-line 5']);

    const copied = find(s, 'staged', 'copied.txt');
    expect(copied).toMatchObject({ kind: 'copied', originalPath: 'orig.txt' });
    const copyDiff = await textDiff(s, copied);
    // An exact copy of the source's HEAD version: no content line (not a 20-line addition),
    // and the source's own modification ("+tail") is not part of the copy entry.
    expect(signs(copyDiff)).toEqual([]);
    expect(copied.lines).toEqual({ added: 0, deleted: 0 });
  });

  it('unstaged rename (intent-to-add): `.R` entry, diff through both paths without --cached', async () => {
    const repo = makeRepo();
    write(repo, 'old.txt', Array.from({ length: 30 }, (_, i) => `${i}`).join('\n') + '\n');
    git(repo, 'add', 'old.txt');
    git(repo, 'commit', '-q', '-m', 'old');
    fs.renameSync(path.join(repo, 'old.txt'), path.join(repo, 'new.txt'));
    fs.appendFileSync(path.join(repo, 'new.txt'), 'thirty\n');
    git(repo, 'add', '-N', 'new.txt');
    const s = await scan(repo);
    const entry = find(s, 'unstaged', 'new.txt');
    expect(entry).toMatchObject({ kind: 'renamed', originalPath: 'old.txt', lines: { added: 1, deleted: 0 } });
    const d = await textDiff(s, entry);
    expect(d.base).toEqual({ kind: 'worktree-vs-index' });
    expect(signs(d).filter((l) => !l.startsWith(' '))).toEqual(['+thirty']);
  });

  it('type change file -> symlink, mode-only change', async () => {
    const repo = makeRepo();
    write(repo, 'run.sh', 'echo hi\n');
    git(repo, 'add', 'run.sh');
    git(repo, 'commit', '-q', '-m', 'script');
    fs.rmSync(path.join(repo, 'README.md'));
    fs.symlinkSync('target/path', path.join(repo, 'README.md'));
    git(repo, 'add', 'README.md');
    fs.chmodSync(path.join(repo, 'run.sh'), 0o755);

    const s = await scan(repo);
    const typeChanged = find(s, 'staged', 'README.md');
    expect(typeChanged).toMatchObject({ kind: 'type-changed', lines: { added: 1, deleted: 1 } });
    const t = await textDiff(s, typeChanged);
    expect(t.symlink).toBe(true);
    expect(signs(t)).toEqual(['-hello', '+target/path', '\\']);

    const modeOnly = find(s, 'unstaged', 'run.sh');
    expect(modeOnly).toMatchObject({ kind: 'modified', lines: { added: 0, deleted: 0 } });
    const m = await textDiff(s, modeOnly);
    expect(m).toMatchObject({ hunks: [], modeChange: { from: '100644', to: '100755' }, symlink: false });
  });

  it('initial commit: staged additions against the empty tree', async () => {
    const tmp = makeTmpDir();
    const repo = path.join(tmp, 'fresh');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q');
    write(repo, 'first.txt', 'one\ntwo\n');
    git(repo, 'add', 'first.txt');
    const s = await scan(repo);
    expect(s).toMatchObject({ initial: true, headOid: null, branch: 'main' });
    const entry = find(s, 'staged', 'first.txt');
    expect(entry).toMatchObject({ kind: 'added', lines: { added: 2, deleted: 0 } });
    const d = await textDiff(s, entry);
    expect(d.base).toEqual({ kind: 'index-vs-head', headOid: null });
    expect(signs(d)).toEqual(['+one', '+two']);
  });

  it('real merge conflicts: UU, AA, DU, UD (no diff in V1)', async () => {
    const repo = makeRepo();
    write(repo, 'both.txt', 'base\n');
    write(repo, 'del-ours.txt', 'base\n');
    write(repo, 'del-theirs.txt', 'base\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'base');
    git(repo, 'switch', '-q', '-c', 'other');
    write(repo, 'both.txt', 'theirs\n');
    write(repo, 'added.txt', 'theirs\n');
    write(repo, 'del-ours.txt', 'theirs\n');
    git(repo, 'rm', '-q', 'del-theirs.txt');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'other');
    git(repo, 'switch', '-q', 'main');
    write(repo, 'both.txt', 'ours\n');
    write(repo, 'added.txt', 'ours\n');
    git(repo, 'rm', '-q', 'del-ours.txt');
    write(repo, 'del-theirs.txt', 'ours\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'main');
    try {
      git(repo, 'merge', '-q', 'other');
    } catch {
      // conflicts expected
    }

    const s = await scan(repo);
    const conflicts = s.entries.filter((e) => e.area === 'conflicted');
    expect(conflicts.map((e) => [e.path, e.kind, e.conflict, e.lines])).toEqual([
      ['added.txt', 'unmerged', 'both-added', null],
      ['both.txt', 'unmerged', 'both-modified', null],
      ['del-ours.txt', 'unmerged', 'deleted-by-us', null],
      ['del-theirs.txt', 'unmerged', 'deleted-by-them', null],
    ]);
    expect(s.counts.conflicted).toBe(4);
    expect(s.lineCounts).toBe('complete'); // conflicts have no line counts by design
    for (const entry of conflicts) {
      expect(await diff(s, entry)).toEqual({ kind: 'conflict', conflict: entry.conflict, fingerprint: entry.fingerprint });
    }
    expect(conflicts[0]?.fingerprint).toMatch(/^c:AA:/);
  });

  it('binary files (tracked and untracked)', async () => {
    const repo = makeRepo();
    fs.writeFileSync(path.join(repo, 'img.bin'), Buffer.from([1, 0, 2, 3]));
    git(repo, 'add', 'img.bin');
    git(repo, 'commit', '-q', '-m', 'bin');
    fs.writeFileSync(path.join(repo, 'img.bin'), Buffer.from([1, 0, 2, 4, 5]));
    fs.writeFileSync(path.join(repo, 'new.bin'), Buffer.from([0, 0, 1]));
    const s = await scan(repo);
    const tracked = find(s, 'unstaged', 'img.bin');
    expect(tracked).toMatchObject({ binary: true, lines: null });
    expect(await diff(s, tracked)).toEqual({ kind: 'binary', base: { kind: 'worktree-vs-index' }, fingerprint: tracked.fingerprint });
    const untracked = find(s, 'untracked', 'new.bin');
    expect(untracked).toMatchObject({ binary: true, lines: null });
    expect(await diff(s, untracked)).toEqual({ kind: 'binary', base: { kind: 'untracked' }, fingerprint: untracked.fingerprint });
    expect(s.lineCounts).toBe('complete');
  });

  it('a 20 MiB worktree file is too-large WITHOUT running git', async () => {
    const repo = makeRepo();
    const tmp = makeTmpDir();
    write(repo, 'big.txt', 'small\n');
    git(repo, 'add', 'big.txt');
    git(repo, 'commit', '-q', '-m', 'big');
    const size = 20 * 1024 * 1024;
    fs.writeFileSync(path.join(repo, 'big.txt'), Buffer.alloc(size, 0x61));
    fs.writeFileSync(path.join(repo, 'big-untracked.txt'), Buffer.alloc(size, 0x61));
    const s = await scan(repo);
    expect(size).toBeGreaterThan(MAX_DIFF_FILE_BYTES);

    const marker = path.join(tmp, 'git-ran');
    const spy = writeScript(tmp, 'git', `touch '${marker}'\nexit 1`);
    for (const entry of [find(s, 'unstaged', 'big.txt'), find(s, 'untracked', 'big-untracked.txt')]) {
      const result = await readFileDiff(entry, { ...OPTIONS, executable: spy, root: s.root, headOid: s.headOid });
      expect(result).toMatchObject({ kind: 'too-large', bytes: size });
    }
    expect(fs.existsSync(marker)).toBe(false);
    // Beyond the untracked line budget per file: lines unknown -> partial.
    expect(find(s, 'untracked', 'big-untracked.txt').lines).toBeNull();
    expect(s.lineCounts).toBe('partial');
  });

  it('a diff output beyond MAX_DIFF_BYTES is too-large (process killed)', async () => {
    const repo = makeRepo();
    // ~3 MiB of new lines in the index (staged: the worktree size check does not apply).
    write(repo, 'huge.txt', `${'x'.repeat(99)}\n`.repeat(30_000));
    git(repo, 'add', 'huge.txt');
    const s = await scan(repo);
    expect(await diff(s, find(s, 'staged', 'huge.txt'))).toMatchObject({ kind: 'too-large', bytes: null });
  });

  it('more than MAX_DIFF_LINES lines -> truncated; a 100 000-character line is cut', async () => {
    const repo = makeRepo();
    write(repo, 'many.txt', Array.from({ length: MAX_DIFF_LINES + 1000 }, (_, i) => `n${i}`).join('\n') + '\n');
    write(repo, 'long.txt', `${'é'.repeat(100_000)}\n`);
    git(repo, 'add', '.');
    const s = await scan(repo);
    const many = await textDiff(s, find(s, 'staged', 'many.txt'));
    expect(many.truncated).toBe(true);
    expect(many.hunks.reduce((n, h) => n + h.lines.length, 0)).toBe(MAX_DIFF_LINES);
    const long = await textDiff(s, find(s, 'staged', 'long.txt'));
    expect(long.truncated).toBe(false);
    expect(long.hunks[0]?.lines[0]).toMatchObject({ t: '+', cut: true });
    expect((long.hunks[0]?.lines[0] as { text: string }).text).toHaveLength(MAX_DIFF_LINE_CHARS);
    expect(long.encoding).toBe('utf8');
  });

  it('hostile and unusual path names are data (spaces, Unicode, quotes, leading -, *, :(top), newline)', async () => {
    const repo = makeRepo();
    const names = [' lead space.txt', 'ünï cødé 日本.txt', `quo"te's.txt`, '-x', '--output=out.txt', '*', ':(top)x', 'new\nline.txt'];
    for (const name of names) write(repo, name, 'before\n');
    write(repo, 'other.txt', 'before\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'names');
    const label = (name: string): string => JSON.stringify(name); // no raw newline in the content
    for (const name of [...names, 'other.txt']) write(repo, name, `after ${label(name)}\n`);
    for (const name of names) write(repo, `untracked ${name}`, `u ${label(name)}\n`);

    const s = await scan(repo);
    for (const name of names) {
      const d = await textDiff(s, find(s, 'unstaged', name));
      // Exactly this file (a glob or magic pathspec would also match other.txt).
      expect(signs(d)).toEqual(['-before', `+after ${label(name)}`]);
      const u = await textDiff(s, find(s, 'untracked', `untracked ${name}`));
      expect(signs(u)).toEqual([`+u ${label(name)}`]);
    }
    expect(fs.existsSync(path.join(repo, 'out.txt'))).toBe(false);
    expect(s.counts).toEqual({ conflicted: 0, staged: 0, unstaged: names.length + 1, untracked: names.length });
  });

  it('untracked symlink to /etc/hosts: shown as its target, never followed', async () => {
    const repo = makeRepo();
    fs.symlinkSync('/etc/hosts', path.join(repo, 'hosts-link'));
    const s = await scan(repo);
    const entry = find(s, 'untracked', 'hosts-link');
    expect(entry.lines).toEqual({ added: 1, deleted: 0 });
    const d = await textDiff(s, entry);
    expect(d.symlink).toBe(true);
    expect(signs(d)).toEqual(['+/etc/hosts', '\\']);
  });

  it('a parent directory symlinked outside the repository is refused (diff, reveal, read)', async () => {
    const repo = makeRepo();
    const outside = makeTmpDir();
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret\n');
    fs.symlinkSync(outside, path.join(repo, 'linkdir'));
    const s = await scan(repo);
    // git reports the symlink itself, never what is behind it.
    expect(s.entries.map((e) => e.path)).toEqual(['linkdir']);

    const crafted: ScannedEntry = { ...find(s, 'untracked', 'linkdir'), path: 'linkdir/secret.txt', fingerprint: 'n|x' };
    expect(await diff(s, crafted)).toEqual({ kind: 'error', reason: REASON_OUTSIDE, fingerprint: 'n|x' });
    expect(await readUntrackedFile(repo, 'linkdir/secret.txt', { maxBytes: 100 })).toEqual({ kind: 'outside' });
    expect(await resolveRevealPath(repo, 'linkdir/secret.txt')).toEqual({ ok: false, reason: 'outside-repository' });
    for (const bad of ['../x', 'a/../../x', '/etc/hosts', 'a\0b', '']) {
      expect(await resolveRevealPath(repo, bad)).toEqual({ ok: false, reason: 'outside-repository' });
      expect(await readUntrackedFile(repo, bad, { maxBytes: 100 })).toEqual({ kind: 'outside' });
    }
  });

  it('resolveRevealPath: existing file / symlink itself / missing', async () => {
    const repo = makeRepo();
    fs.symlinkSync('/etc/hosts', path.join(repo, 'l'));
    expect(await resolveRevealPath(repo, 'README.md')).toEqual({ ok: true, absolutePath: path.join(repo, 'README.md') });
    expect(await resolveRevealPath(repo, 'l')).toEqual({ ok: true, absolutePath: path.join(repo, 'l') });
    expect(await resolveRevealPath(repo, 'gone.txt')).toEqual({ ok: false, reason: 'not-on-disk' });
    expect(await resolveRevealPath(repo, 'no/dir/gone.txt')).toEqual({ ok: false, reason: 'not-on-disk' });
  });

  it('a file replaced between lstat and open -> stale (symlink, other file, FIFO)', async () => {
    const repo = makeRepo();
    const outside = makeTmpDir();
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret\n');
    write(repo, 'victim.txt', 'innocent\n');
    const s = await scan(repo);
    const entry = find(s, 'untracked', 'victim.txt');
    const victim = path.join(repo, 'victim.txt');

    const replaceWith = (kind: 'symlink' | 'file' | 'fifo') => async (): Promise<void> => {
      fs.rmSync(victim);
      if (kind === 'symlink') fs.symlinkSync(path.join(outside, 'secret.txt'), victim);
      else if (kind === 'file') fs.writeFileSync(victim, 'innocent\n'); // same content, other inode
      else execFileSync('/usr/bin/mkfifo', [victim]);
    };
    for (const kind of ['symlink', 'file', 'fifo'] as const) {
      fs.rmSync(victim, { force: true });
      fs.writeFileSync(victim, 'innocent\n');
      const fresh = find(await scan(repo), 'untracked', 'victim.txt');
      expect(await diff(s, fresh, { afterLstat: replaceWith(kind) }), kind).toEqual({ kind: 'stale' });
    }
    // Modified after the scan (no race): the fingerprint no longer matches -> stale.
    fs.rmSync(victim, { force: true });
    fs.writeFileSync(victim, 'changed since the scan\n');
    expect(await diff(s, entry)).toEqual({ kind: 'stale' });
  });

  it('an unstaged file modified after the scan -> stale', async () => {
    const repo = makeRepo();
    write(repo, 'README.md', 'v2\n');
    const s = await scan(repo);
    const entry = find(s, 'unstaged', 'README.md');
    expect((await diff(s, entry)).kind).toBe('text');
    write(repo, 'README.md', 'v3 longer\n');
    expect(await diff(s, entry)).toEqual({ kind: 'stale' });
  });

  it('non-repository and missing directories', async () => {
    const tmp = makeTmpDir();
    expect(await readChanges(tmp, OPTIONS)).toEqual({ state: 'not-repository', checkedAt: NOW });
    expect(await readChanges(path.join(tmp, 'nope'), OPTIONS)).toEqual({ state: 'missing', checkedAt: NOW });
  });

  it('maxEntries truncates the ordered list, counts and totals stay complete', async () => {
    const repo = makeRepo();
    write(repo, 'README.md', 'changed\n');
    for (let i = 0; i < 6; i += 1) write(repo, `u${i}.txt`, `${i}\n`);
    const s = await scan(repo, { maxEntries: 4 });
    expect(s.entries.map((e) => [e.area, e.path])).toEqual([
      ['unstaged', 'README.md'],
      ['untracked', 'u0.txt'],
      ['untracked', 'u1.txt'],
      ['untracked', 'u2.txt'],
    ]);
    expect(s.truncated).toBe(true);
    expect(s.counts).toEqual({ conflicted: 0, staged: 0, unstaged: 1, untracked: 6 });
    expect(s.totals).toEqual({ added: 7, deleted: 1 });
  });

  it('order: conflicted, staged, unstaged, untracked, then by path', async () => {
    const repo = makeRepo();
    write(repo, 'b.txt', 'b\n');
    write(repo, 'a.txt', 'a\n');
    git(repo, 'add', '.');
    write(repo, 'README.md', 'x\n');
    write(repo, 'Z.txt', 'z\n');
    write(repo, 'c.txt', 'c\n');
    const s = await scan(repo);
    expect(s.entries.map((e) => `${e.area}:${e.path}`)).toEqual([
      'staged:a.txt',
      'staged:b.txt',
      'unstaged:README.md',
      'untracked:Z.txt',
      'untracked:c.txt',
    ]);
  });

  it('untracked line budget: beyond it lines are null and lineCounts partial', async () => {
    const repo = makeRepo();
    write(repo, 'a.txt', '1\n2\n');
    write(repo, 'b.txt', '1\n');
    const s = await scan(repo, { untrackedLineBudget: { files: 1, bytes: 1024 } });
    expect(find(s, 'untracked', 'a.txt').lines).toEqual({ added: 2, deleted: 0 });
    expect(find(s, 'untracked', 'b.txt').lines).toBeNull();
    expect(s.lineCounts).toBe('partial');
    expect(s.totals).toEqual({ added: 2, deleted: 0 });
    // The fingerprint is still recorded, so the diff works.
    expect(signs(await textDiff(s, find(s, 'untracked', 'b.txt')))).toEqual(['+1']);
  });

  it('numstat failure: the listing is still returned, lines unknown, lineCounts unavailable', async () => {
    const repo = makeRepo();
    const tmp = makeTmpDir();
    write(repo, 'README.md', 'x\n');
    write(repo, 'staged.txt', 's\n');
    git(repo, 'add', 'staged.txt');
    const wrapper = writeScript(tmp, 'git', `for a in "$@"; do [ "$a" = "--numstat" ] && exit 1; done\nexec '${GIT}' "$@"`);
    const s = await scan(repo, { executable: wrapper });
    expect(s.entries.map((e) => [e.area, e.path, e.lines])).toEqual([
      ['staged', 'staged.txt', null],
      ['unstaged', 'README.md', null],
    ]);
    expect(s.lineCounts).toBe('unavailable');
  });

  it('every git invocation is read-only and goes through the safe argv builder', async () => {
    const repo = makeRepo();
    const tmp = makeTmpDir();
    const log = path.join(tmp, 'log');
    fs.mkdirSync(log);
    const wrapper = writeScript(tmp, 'git', `f=$(mktemp '${log}/inv.XXXXXX')\nprintf '%s\\0' "$@" > "$f"\nexec '${GIT}' "$@"`);
    write(repo, 'README.md', 'hello\nmore\n');
    git(repo, 'add', 'README.md');
    write(repo, 'README.md', 'hello\nmore\nagain\n');
    git(repo, 'mv', '--', 'README.md', '-renamed.md');
    write(repo, 'u.txt', 'u\n');
    const s = await scan(repo, { executable: wrapper });
    for (const entry of s.entries) await readFileDiff(entry, { ...OPTIONS, executable: wrapper, root: s.root, headOid: s.headOid });

    const invocations = fs.readdirSync(log).map((f) => fs.readFileSync(path.join(log, f), 'utf8').split('\0').slice(0, -1));
    expect(invocations.length).toBeGreaterThanOrEqual(5);
    const subcommands = new Set<string>();
    for (const argv of invocations) {
      expect(argv.slice(0, 8)).toEqual([
        '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', argv[4], '-c', 'diff.autoRefreshIndex=false', '--literal-pathspecs',
      ]);
      let index = 8;
      while (argv[index] === '-c') index += 2;
      const sub = argv[index]!;
      subcommands.add(sub);
      expect(['rev-parse', 'config', 'status', 'diff']).toContain(sub);
      if (sub === 'config') expect(argv.slice(index)).toEqual(['config', '-z', '--get-regexp', expect.stringMatching(/^\^(filter|diff)\\\.$/)]);
      if (sub === 'diff') {
        for (const flag of ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all']) expect(argv).toContain(flag);
      }
      const dashdash = argv.indexOf('--');
      const pathArgs = dashdash < 0 ? [] : argv.slice(dashdash + 1);
      // A path never appears before `--`.
      for (const p of ['-renamed.md', 'README.md', 'u.txt']) {
        expect(argv.slice(0, dashdash < 0 ? argv.length : dashdash)).not.toContain(p);
      }
      if (sub === 'diff' && !argv.includes('--numstat')) expect(pathArgs.length).toBeGreaterThan(0);
    }
    expect([...subcommands].sort()).toEqual(['config', 'diff', 'rev-parse', 'status']);
  });

  it('NON-MUTATION: .git is byte-identical after listing + numstat + every diff (stat-dirty index), with a control', async () => {
    const tmp = makeTmpDir();
    const repo = makeRepo(tmp, 'repo');
    write(repo, 'keep.txt', Array.from({ length: 30 }, (_, i) => `k${i}`).join('\n') + '\n');
    write(repo, 'mm.txt', 'one\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'more');
    git(repo, 'mv', 'keep.txt', 'kept.txt');
    write(repo, 'mm.txt', 'one\ntwo\n');
    git(repo, 'add', 'mm.txt');
    write(repo, 'mm.txt', 'one\ntwo\nthree\n');
    write(repo, 'staged-new.txt', 'n\n');
    git(repo, 'add', 'staged-new.txt');
    write(repo, 'untracked.txt', 'u\n');
    fs.symlinkSync('/etc/hosts', path.join(repo, 'link'));
    // Stat-dirty: same content, new mtime -> a plain git would refresh (rewrite) the index.
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(repo, 'README.md'), future, future);

    const gitDir = path.join(repo, '.git');
    const before = snapshotTree(gitDir);
    const worktreeBefore = snapshotTree(repo);
    for (let round = 0; round < 2; round += 1) {
      const s = await scan(repo);
      expect(s.entries.length).toBeGreaterThanOrEqual(5);
      for (const entry of s.entries) expect(['text', 'binary']).toContain((await diff(s, entry)).kind);
    }
    expect(snapshotTree(gitDir)).toEqual(before);
    expect(snapshotTree(repo)).toEqual(worktreeBefore);
    expect(fs.existsSync(path.join(gitDir, 'index.lock'))).toBe(false);

    // Control 1: TermHub's own worktree numstat WITHOUT diff.autoRefreshIndex=false rewrites the index,
    // despite --no-optional-locks and GIT_OPTIONAL_LOCKS=0 (why the builder forces it).
    execFileSync(GIT!, ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', repo, '--literal-pathspecs', ...numstatCommand(false)], {
      env: TEST_GIT_ENV,
    });
    const afterControl = snapshotTree(gitDir);
    expect(afterControl.get('index')).not.toBe(before.get('index'));
    expect(fs.existsSync(path.join(gitDir, 'index.lock'))).toBe(false);
  });

  it('NON-MUTATION control 2: a plain git status rewrites a stat-dirty index (the snapshot is sensitive)', async () => {
    const repo = makeRepo();
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(repo, 'README.md'), future, future);
    const gitDir = path.join(repo, '.git');
    const before = snapshotTree(gitDir);
    await scan(repo);
    expect(snapshotTree(gitDir)).toEqual(before);
    git(repo, 'status', '--porcelain');
    expect(snapshotTree(gitDir).get('index')).not.toBe(before.get('index'));
  });
});
