import { describe, expect, it } from 'vitest';
import { abbreviateOid, parsePorcelainV2, PorcelainParseError } from '../src';

const OID = '84bbdc1dfe6cf925e4914e55dc5972458e7bf8b4';
const H = '61780798228d17af2d34fce4cfbdf35556832472';
const Z = '0000000000000000000000000000000000000000';

const z = (...records: string[]): string => records.map((r) => `${r}\0`).join('');
const head = (branch = 'main', oid = OID) => [`# branch.oid ${oid}`, `# branch.head ${branch}`];
const ordinary = (xy: string, path: string) => `1 ${xy} N... 100644 100644 100644 ${H} ${H} ${path}`;
const renamed = (xy: string, score: string, path: string) => `2 ${xy} N... 100644 100644 100644 ${H} ${H} ${score} ${path}`;
const unmerged = (xy: string, path: string) => `u ${xy} N... 100644 100644 100644 100644 ${H} ${H} ${H} ${path}`;

describe('parsePorcelainV2 — headers', () => {
  it('clean branch without upstream', () => {
    const s = parsePorcelainV2(z(...head()), 500);
    expect(s).toEqual({
      oid: OID,
      branch: 'main',
      detached: false,
      initial: false,
      sync: { state: 'none' },
      counts: { changed: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
      files: [],
      filesTruncated: false,
    });
  });

  it('initial commit', () => {
    const s = parsePorcelainV2(z('# branch.oid (initial)', '# branch.head main'), 500);
    expect(s).toMatchObject({ oid: null, initial: true, branch: 'main', detached: false });
  });

  it('detached HEAD: no branch, sync none even if headers are odd', () => {
    const s = parsePorcelainV2(z(...head('(detached)')), 500);
    expect(s).toMatchObject({ branch: null, detached: true, sync: { state: 'none' } });
  });

  it('tracking with ahead/behind', () => {
    const s = parsePorcelainV2(z(...head(), '# branch.upstream origin/main', '# branch.ab +3 -12'), 500);
    expect(s.sync).toEqual({ state: 'tracking', upstream: 'origin/main', ahead: 3, behind: 12 });
  });

  it('upstream gone: upstream header without ab', () => {
    const s = parsePorcelainV2(z(...head(), '# branch.upstream origin/feature'), 500);
    expect(s.sync).toEqual({ state: 'gone', upstream: 'origin/feature' });
  });

  it('branch names with slashes; unknown headers ignored (stash, future)', () => {
    const s = parsePorcelainV2(z(...head('feature/x-1'), '# stash 2', '# branch.future value'), 500);
    expect(s.branch).toBe('feature/x-1');
  });

  it('missing branch.head -> parse error', () => {
    expect(() => parsePorcelainV2(z(`# branch.oid ${OID}`), 500)).toThrow(PorcelainParseError);
    expect(() => parsePorcelainV2('', 500)).toThrow(PorcelainParseError);
  });

  it('invalid ab header -> parse error', () => {
    expect(() => parsePorcelainV2(z(...head(), '# branch.upstream o/m', '# branch.ab 3 12'), 500)).toThrow(PorcelainParseError);
  });
});

describe('parsePorcelainV2 — entries', () => {
  it('ordinary changes: staged / unstaged / both, kinds', () => {
    const s = parsePorcelainV2(
      z(
        ...head(),
        ordinary('M.', 'staged.txt'),
        ordinary('.M', 'unstaged.txt'),
        ordinary('MM', 'both.txt'),
        ordinary('A.', 'added.txt'),
        ordinary('AM', 'added-then-modified.txt'),
        ordinary('.D', 'deleted-wt.txt'),
        ordinary('D.', 'deleted-idx.txt'),
        ordinary('.T', 'typechange.txt'),
      ),
      500,
    );
    expect(s.files.map((f) => [f.path, f.kind, f.staged, f.unstaged])).toEqual([
      ['staged.txt', 'modified', true, false],
      ['unstaged.txt', 'modified', false, true],
      ['both.txt', 'modified', true, true],
      ['added.txt', 'added', true, false],
      ['added-then-modified.txt', 'added', true, true],
      ['deleted-wt.txt', 'deleted', false, true],
      ['deleted-idx.txt', 'deleted', true, false],
      ['typechange.txt', 'type-changed', false, true],
    ]);
    expect(s.counts).toEqual({ changed: 8, staged: 5, unstaged: 5, untracked: 0, conflicted: 0 });
  });

  it('rename and copy carry the original path from the next NUL field', () => {
    const s = parsePorcelainV2(z(...head(), renamed('R.', 'R100', 'new name.txt'), 'old name.txt', renamed('C.', 'C75', 'copy'), 'src', ordinary('.M', 'after')), 500);
    expect(s.files).toEqual([
      { path: 'new name.txt', originalPath: 'old name.txt', kind: 'renamed', staged: true, unstaged: false },
      { path: 'copy', originalPath: 'src', kind: 'copied', staged: true, unstaged: false },
      { path: 'after', originalPath: null, kind: 'modified', staged: false, unstaged: true },
    ]);
  });

  it('rename modified in worktree is still a rename, staged and unstaged', () => {
    const s = parsePorcelainV2(z(...head(), renamed('RM', 'R90', 'b'), 'a'), 500);
    expect(s.files[0]).toMatchObject({ kind: 'renamed', staged: true, unstaged: true, originalPath: 'a' });
  });

  it('unmerged entries: kind unmerged, counted as conflicted and changed', () => {
    const s = parsePorcelainV2(z(...head(), unmerged('UU', 'conflict.txt'), unmerged('AA', 'both added'), unmerged('DU', 'x')), 500);
    expect(s.files.every((f) => f.kind === 'unmerged' && !f.staged && !f.unstaged)).toBe(true);
    expect(s.files.map((f) => f.path)).toEqual(['conflict.txt', 'both added', 'x']);
    expect(s.counts).toEqual({ changed: 3, staged: 0, unstaged: 0, untracked: 0, conflicted: 3 });
  });

  it('untracked counted; ignored skipped', () => {
    const s = parsePorcelainV2(z(...head(), '? new.txt', '? dir/', '! ignored.log'), 500);
    expect(s.files.map((f) => [f.path, f.kind])).toEqual([
      ['new.txt', 'untracked'],
      ['dir/', 'untracked'],
    ]);
    expect(s.counts.untracked).toBe(2);
    expect(s.counts.changed).toBe(0);
  });

  it('paths with spaces, unicode, newlines and leading spaces are kept verbatim', () => {
    const weird = ['a b  c.txt', 'é—日本.md', 'line\nbreak', ' lead', 'tab\there'];
    const s = parsePorcelainV2(z(...head(), ...weird.map((p) => ordinary('.M', p)), '? new\nline', renamed('R.', 'R100', 'to\nx'), 'from\ny'), 500);
    expect(s.files.map((f) => f.path)).toEqual([...weird, 'new\nline', 'to\nx']);
    expect(s.files[6]?.originalPath).toBe('from\ny');
  });

  it('submodule entries are treated as files', () => {
    const s = parsePorcelainV2(z(...head(), `1 .M SC.. 160000 160000 160000 ${H} ${H} vendor/lib`), 500);
    expect(s.files[0]).toMatchObject({ path: 'vendor/lib', kind: 'modified', unstaged: true });
  });

  it('new file with zero oids', () => {
    const s = parsePorcelainV2(z(...head(), `1 A. N... 000000 100644 100644 ${Z} ${H} sub/u`), 500);
    expect(s.files[0]).toMatchObject({ path: 'sub/u', kind: 'added' });
  });

  it('truncates files to maxFiles but keeps complete counts', () => {
    const records = Array.from({ length: 7 }, (_, i) => ordinary('.M', `f${i}`));
    const s = parsePorcelainV2(z(...head(), ...records, '? u1', '? u2'), 5);
    expect(s.files).toHaveLength(5);
    expect(s.filesTruncated).toBe(true);
    expect(s.counts).toMatchObject({ changed: 7, untracked: 2, unstaged: 7 });
    expect(parsePorcelainV2(z(...head(), ...records), 7).filesTruncated).toBe(false);
    expect(parsePorcelainV2(z(...head(), ...records), 0)).toMatchObject({ files: [], filesTruncated: true });
  });

  it.each([
    ['unknown entry type', 'x something'],
    ['truncated ordinary', '1 .M N... 100644'],
    ['bad XY', ordinary('ZZ', 'p')],
    ['empty untracked path', '? '],
    ['no separator', '1'],
  ])('malformed: %s -> PorcelainParseError', (_label, record) => {
    expect(() => parsePorcelainV2(z(...head(), record), 500)).toThrow(PorcelainParseError);
  });

  it('rename without source -> PorcelainParseError', () => {
    expect(() => parsePorcelainV2(`# branch.oid ${OID}\0# branch.head main\0${renamed('R.', 'R100', 'b')}\0`, 500)).toThrow(
      PorcelainParseError,
    );
  });

  it('rejects an invalid maxFiles', () => {
    expect(() => parsePorcelainV2('', -1)).toThrow(RangeError);
  });
});

describe('abbreviateOid', () => {
  it('7 chars or null', () => {
    expect(abbreviateOid(OID)).toBe('84bbdc1');
    expect(abbreviateOid(null)).toBeNull();
  });
});
