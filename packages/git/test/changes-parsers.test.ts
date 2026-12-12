import { describe, expect, it } from 'vitest';
import { MAX_DIFF_LINE_CHARS, MAX_DIFF_LINES } from '@termhub/shared/constants';
import { entriesFromPorcelain } from '../src/changes';
import {
  buildAddedFileDiff,
  countLines,
  looksBinary,
  numstatByPath,
  NumstatParseError,
  parseNumstatZ,
  parsePorcelainEntries,
  parseUnifiedPatch,
  PatchParseError,
  PorcelainParseError,
} from '../src';

const entriesFromPorcelainForTests = (entries: Parameters<typeof entriesFromPorcelain>[0]) =>
  entriesFromPorcelain(entries).map((item) => item.entry);

const H1 = '1111111111111111111111111111111111111111';
const H2 = '2222222222222222222222222222222222222222';
const H3 = '3333333333333333333333333333333333333333';
const z = (...records: string[]): string => records.map((r) => `${r}\0`).join('');
const HEAD = ['# branch.oid 84bbdc1dfe6cf925e4914e55dc5972458e7bf8b4', '# branch.head main'];

describe('parseNumstatZ', () => {
  it('text, binary and rename (3-field NUL form) records', () => {
    const out = '3\t1\tsrc/a.ts\0' + '-\t-\timg.png\0' + '2\t0\t\0old name.txt\0new\tname.txt\0' + '0\t0\twith\nnewline\0';
    expect(parseNumstatZ(out)).toEqual([
      { path: 'src/a.ts', originalPath: null, added: 3, deleted: 1, binary: false },
      { path: 'img.png', originalPath: null, added: null, deleted: null, binary: true },
      { path: 'new\tname.txt', originalPath: 'old name.txt', added: 2, deleted: 0, binary: false },
      { path: 'with\nnewline', originalPath: null, added: 0, deleted: 0, binary: false },
    ]);
  });

  it('empty output -> no record', () => {
    expect(parseNumstatZ('')).toEqual([]);
  });

  it('malformed output -> error, never a partial result', () => {
    for (const bad of ['garbage\0', '1\t2\0', '-\t3\tx\0', '1\t1\t\0only-source\0', 'x\ty\tpath\0', '1\t1\tok\0bad\0']) {
      expect(() => parseNumstatZ(bad)).toThrow(NumstatParseError);
    }
  });

  it('numstatByPath sums a path reported twice (type change); binary wins', () => {
    const map = numstatByPath(parseNumstatZ('0\t3\tf\0' + '1\t0\tf\0' + '-\t-\tb\0' + '1\t0\tb\0'));
    expect(map.get('f')).toEqual({ added: 1, deleted: 3, binary: false });
    expect(map.get('b')).toEqual({ added: null, deleted: null, binary: true });
  });
});

describe('parseUnifiedPatch', () => {
  const header = 'diff --git a/f b/f\nindex 1111111..2222222 100644\n--- a/f\n+++ b/f\n';

  it('multiple hunks with line numbers and function context', () => {
    const p = parseUnifiedPatch(
      header + '@@ -1,2 +1,2 @@ fn a()\n ctx\n-old\n+new\n@@ -10 +10,2 @@\n ten\n+eleven\n',
    );
    expect(p.binary).toBe(false);
    expect(p.hunks).toHaveLength(2);
    expect(p.hunks[0]).toEqual({
      header: '@@ -1,2 +1,2 @@ fn a()',
      oldStart: 1,
      oldLines: 2,
      newStart: 1,
      newLines: 2,
      lines: [
        { t: ' ', old: 1, new: 1, text: 'ctx' },
        { t: '-', old: 2, new: null, text: 'old' },
        { t: '+', old: null, new: 2, text: 'new' },
      ],
    });
    // `@@ -10 +10,2 @@`: a missing count means 1.
    expect(p.hunks[1]).toMatchObject({ oldStart: 10, oldLines: 1, newStart: 10, newLines: 2 });
    expect(p.hunks[1]?.lines).toEqual([
      { t: ' ', old: 10, new: 10, text: 'ten' },
      { t: '+', old: null, new: 11, text: 'eleven' },
    ]);
    expect(p).toMatchObject({ modeChange: null, symlink: false, truncated: false, encoding: 'utf8' });
  });

  it('`@@ -1 +1 @@` and "\\ No newline at end of file" on both sides', () => {
    const p = parseUnifiedPatch(header + '@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n');
    expect(p.hunks[0]?.lines).toEqual([
      { t: '-', old: 1, new: null, text: 'a' },
      { t: '\\', text: 'No newline at end of file' },
      { t: '+', old: null, new: 1, text: 'b' },
      { t: '\\', text: 'No newline at end of file' },
    ]);
  });

  it('CRLF is preserved in the text; Unicode intact; empty context line (suppressBlankEmpty)', () => {
    const p = parseUnifiedPatch(header + '@@ -1,3 +1,3 @@\n a\r\n\n-é🙂\r\n+日本\r\n');
    expect(p.hunks[0]?.lines).toEqual([
      { t: ' ', old: 1, new: 1, text: 'a\r' },
      { t: ' ', old: 2, new: 2, text: '' },
      { t: '-', old: 3, new: null, text: 'é🙂\r' },
      { t: '+', old: null, new: 3, text: '日本\r' },
    ]);
  });

  it('content lines that look like headers are consumed by the hunk counts', () => {
    const p = parseUnifiedPatch(header + '@@ -1 +1,3 @@\n-x\n+++ not a header\n+--- neither\n+diff --git a b\n');
    expect(p.hunks[0]?.lines.map((l) => l.text)).toEqual(['x', '++ not a header', '--- neither', 'diff --git a b']);
  });

  it('mode-only change', () => {
    const p = parseUnifiedPatch('diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n');
    expect(p).toMatchObject({ hunks: [], modeChange: { from: '100644', to: '100755' }, binary: false, symlink: false });
  });

  it('copy-destination keeps only the copy section (the modified source is not part of the entry)', () => {
    const out =
      'diff --git a/orig b/orig\nindex 1..2 100644\n--- a/orig\n+++ b/orig\n@@ -1 +1,2 @@\n x\n+tail\n' +
      'diff --git a/orig b/copy\nsimilarity index 90%\ncopy from orig\ncopy to copy\n--- a/orig\n+++ b/copy\n@@ -1 +1 @@\n-x\n+y\n';
    expect(parseUnifiedPatch(out).hunks).toHaveLength(2);
    const p = parseUnifiedPatch(out, { sections: 'copy-destination' });
    expect(p.hunks).toHaveLength(1);
    expect(p.hunks[0]?.lines.map((l) => l.text)).toEqual(['x', 'y']);
    // Fallback: copy not detected -> the copy is shown as a new file.
    const added = 'diff --git a/orig b/orig\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/copy b/copy\nnew file mode 100644\n@@ -0,0 +1 @@\n+x\n';
    expect(parseUnifiedPatch(added, { sections: 'copy-destination' }).hunks.map((h) => h.header)).toEqual(['@@ -0,0 +1 @@']);
  });

  it('Binary files … differ', () => {
    const p = parseUnifiedPatch('diff --git a/x.bin b/x.bin\nindex 1..2 100644\nBinary files a/x.bin and b/x.bin differ\n');
    expect(p).toMatchObject({ binary: true, hunks: [] });
  });

  it('symlink (mode 120000) and type change (two sections)', () => {
    const p = parseUnifiedPatch(
      'diff --git a/l b/l\ndeleted file mode 100644\nindex 1..0\n--- a/l\n+++ /dev/null\n@@ -1 +0,0 @@\n-text\n' +
        'diff --git a/l b/l\nnew file mode 120000\nindex 0..2\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+target\n\\ No newline at end of file\n',
    );
    expect(p.symlink).toBe(true);
    expect(p.hunks).toHaveLength(2);
    expect(p.hunks[1]?.lines[0]).toEqual({ t: '+', old: null, new: 1, text: 'target' });
  });

  it('headers with noprefix / mnemonicPrefix / srcPrefix / quoted paths are ignored', () => {
    for (const fileHeader of [
      'diff --git f f\n--- f\n+++ f\n',
      'diff --git i/f w/f\n--- i/f\n+++ w/f\n',
      'diff --git SRC/f DST/f\n--- SRC/f\n+++ DST/f\n',
      'diff --git "a/sp\\303\\251cial\\n" "b/sp\\303\\251cial\\n"\nsimilarity index 90%\nrename from x\nrename to y\n',
    ]) {
      const p = parseUnifiedPatch(fileHeader + '@@ -1 +1 @@\n-a\n+b\n');
      expect(p.hunks[0]?.lines).toHaveLength(2);
    }
  });

  it('line cap -> truncated; line length cap -> cut (no split surrogate)', () => {
    const body = Array.from({ length: 30 }, (_, i) => `+l${i}`).join('\n');
    const p = parseUnifiedPatch(`${header}@@ -0,0 +1,30 @@\n${body}\n`, { maxLines: 10 });
    expect(p.truncated).toBe(true);
    expect(p.hunks[0]?.lines).toHaveLength(10);

    const long = `+${'a'.repeat(9)}🙂${'b'.repeat(20)}`;
    const q = parseUnifiedPatch(`${header}@@ -0,0 +1 @@\n${long}\n`, { maxLineChars: 10 });
    expect(q.hunks[0]?.lines[0]).toEqual({ t: '+', old: null, new: 1, text: 'a'.repeat(9), cut: true });
    expect(q.truncated).toBe(false);
  });

  it('defaults are the shared caps', () => {
    const body = Array.from({ length: MAX_DIFF_LINES + 5 }, () => `+${'x'.repeat(MAX_DIFF_LINE_CHARS + 5)}`).join('\n');
    const p = parseUnifiedPatch(`${header}@@ -0,0 +1,${MAX_DIFF_LINES + 5} @@\n${body}\n`);
    expect(p.truncated).toBe(true);
    expect(p.hunks[0]?.lines).toHaveLength(MAX_DIFF_LINES);
    expect(p.hunks[0]?.lines[0]).toMatchObject({ cut: true });
    expect((p.hunks[0]?.lines[0] as { text: string }).text).toHaveLength(MAX_DIFF_LINE_CHARS);
  });

  it('invalid UTF-8 -> lossy (replacement characters)', () => {
    const bytes = Buffer.concat([Buffer.from(`${header}@@ -1 +1 @@\n-a\n+`), Buffer.from([0xff, 0xfe]), Buffer.from('\n')]);
    const p = parseUnifiedPatch(bytes);
    expect(p.encoding).toBe('lossy');
    expect((p.hunks[0]?.lines[1] as { text: string }).text).toBe('��');
    expect(parseUnifiedPatch(Buffer.from(`${header}@@ -1 +1 @@\n-é\n+ü\n`)).encoding).toBe('utf8');
  });

  it('empty output -> no hunk', () => {
    expect(parseUnifiedPatch('')).toMatchObject({ hunks: [], binary: false, truncated: false });
  });

  it('malformed output -> error, never a partial lie', () => {
    for (const bad of [
      '@@ -1 +1 @@\n-a\n+b\n', // no file header
      `${header}@@ -1,3 +1,3 @@\n a\n-b\n`, // truncated hunk
      `${header}@@ -1 +1 @@\n-a\n-b\n+c\n`, // more removals than announced
      `${header}@@ -1 +1 @@\n?a\n+b\n`, // unknown marker
      `${header}@@ bogus @@\n`,
      `${header}\\ No newline at end of file\n`,
      'random text\n',
    ]) {
      expect(() => parseUnifiedPatch(bad), JSON.stringify(bad)).toThrow(PatchParseError);
    }
  });
});

describe('buildAddedFileDiff / countLines / looksBinary', () => {
  it('one hunk of added lines, final newline handling', () => {
    expect(buildAddedFileDiff(Buffer.from('a\nb\n'), false)).toEqual({
      hunks: [
        {
          header: '@@ -0,0 +1,2 @@',
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 2,
          lines: [
            { t: '+', old: null, new: 1, text: 'a' },
            { t: '+', old: null, new: 2, text: 'b' },
          ],
        },
      ],
      truncated: false,
      encoding: 'utf8',
    });
    const noEol = buildAddedFileDiff(Buffer.from('x'), false);
    expect(noEol.hunks[0]?.header).toBe('@@ -0,0 +1 @@');
    expect(noEol.hunks[0]?.lines.at(-1)).toEqual({ t: '\\', text: 'No newline at end of file' });
    expect(buildAddedFileDiff(Buffer.alloc(0), false).hunks).toEqual([]);
  });

  it('partial read drops the incomplete last line and is truncated', () => {
    const d = buildAddedFileDiff(Buffer.from('one\ntwo\nthr'), true);
    expect(d.truncated).toBe(true);
    expect(d.hunks[0]?.lines.map((l) => l.text)).toEqual(['one', 'two']);
  });

  it('line caps', () => {
    const d = buildAddedFileDiff(Buffer.from('1\n2\n3\n4\n'), false, { maxLines: 2 });
    expect(d.truncated).toBe(true);
    expect(d.hunks[0]?.lines).toHaveLength(2);
  });

  it('countLines like numstat; NUL in the first 8000 bytes is binary', () => {
    expect(countLines(Buffer.from(''))).toBe(0);
    expect(countLines(Buffer.from('a'))).toBe(1);
    expect(countLines(Buffer.from('a\n'))).toBe(1);
    expect(countLines(Buffer.from('a\nb'))).toBe(2);
    expect(looksBinary(Buffer.from('a\0b'))).toBe(true);
    expect(looksBinary(Buffer.concat([Buffer.alloc(8000, 0x61), Buffer.from([0])]))).toBe(false);
  });
});

describe('parsePorcelainEntries (raw codes for the Changes Explorer)', () => {
  it('ordinary, rename, unmerged and untracked entries keep x / y, modes, oids, score', () => {
    const out = z(
      ...HEAD,
      `1 MM N... 100644 100644 100755 ${H1} ${H2} file with space.txt`,
      `2 R. N... 100644 100644 100644 ${H1} ${H1} R87 new.txt`,
      'old.txt',
      `u UU N... 100644 100644 100644 100644 ${H1} ${H2} ${H3} conflict.txt`,
      '? untracked.txt',
      '! ignored.txt',
    );
    const parsed = parsePorcelainEntries(out);
    expect(parsed).toMatchObject({ branch: 'main', detached: false, initial: false });
    expect(parsed.entries).toEqual([
      { type: 'ordinary', x: 'M', y: 'M', sub: 'N...', mH: '100644', mI: '100644', mW: '100755', hH: H1, hI: H2, path: 'file with space.txt' },
      { type: 'rename', x: 'R', y: '.', sub: 'N...', mH: '100644', mI: '100644', mW: '100644', hH: H1, hI: H1, score: 'R87', path: 'new.txt', originalPath: 'old.txt' },
      { type: 'unmerged', x: 'U', y: 'U', sub: 'N...', m1: '100644', m2: '100644', m3: '100644', mW: '100644', h1: H1, h2: H2, h3: H3, path: 'conflict.txt' },
      { type: 'untracked', path: 'untracked.txt' },
    ]);
  });

  it('the 7 conflict types', () => {
    const codes = ['UU', 'AA', 'DD', 'AU', 'UA', 'DU', 'UD'];
    const out = z(...HEAD, ...codes.map((xy) => `u ${xy} N... 100644 100644 100644 100644 ${H1} ${H2} ${H3} ${xy}.txt`));
    const scanned = entriesFromPorcelainForTests(parsePorcelainEntries(out).entries);
    expect(scanned.map((s) => [s.path, s.area, s.kind, s.conflict])).toEqual([
      ['UU.txt', 'conflicted', 'unmerged', 'both-modified'],
      ['AA.txt', 'conflicted', 'unmerged', 'both-added'],
      ['DD.txt', 'conflicted', 'unmerged', 'both-deleted'],
      ['AU.txt', 'conflicted', 'unmerged', 'added-by-us'],
      ['UA.txt', 'conflicted', 'unmerged', 'added-by-them'],
      ['DU.txt', 'conflicted', 'unmerged', 'deleted-by-us'],
      ['UD.txt', 'conflicted', 'unmerged', 'deleted-by-them'],
    ]);
    // An impossible unmerged code is a parse error, never a guess.
    expect(() => entriesFromPorcelainForTests(parsePorcelainEntries(z(...HEAD, `u MM N... 1 1 1 1 ${H1} ${H2} ${H3} x`)).entries)).toThrow(
      PorcelainParseError,
    );
  });

  it('XY split: staged kind from X, unstaged kind from Y, rename source on the renamed side only', () => {
    const out = z(
      ...HEAD,
      `1 MM N... 100644 100644 100644 ${H1} ${H2} mm.txt`,
      `1 A. N... 000000 100644 100644 ${Z()} ${H2} added.txt`,
      `1 .D N... 100644 100644 000000 ${H1} ${H1} gone.txt`,
      `1 T. N... 100644 120000 120000 ${H1} ${H2} link`,
      `2 RM N... 100644 100644 100644 ${H1} ${H1} R100 renamed.txt`,
      'source.txt',
      `2 .R N... 100644 100644 100644 ${H1} ${H1} R100 ita-new.txt`,
      'ita-old.txt',
      `2 C. N... 100644 100644 100644 ${H1} ${H1} C75 copy.txt`,
      'orig.txt',
    );
    const scanned = entriesFromPorcelainForTests(parsePorcelainEntries(out).entries);
    expect(scanned.map((s) => [s.area, s.kind, s.path, s.originalPath])).toEqual([
      ['staged', 'modified', 'mm.txt', null],
      ['unstaged', 'modified', 'mm.txt', null],
      ['staged', 'added', 'added.txt', null],
      ['unstaged', 'deleted', 'gone.txt', null],
      ['staged', 'type-changed', 'link', null],
      ['staged', 'renamed', 'renamed.txt', 'source.txt'],
      ['unstaged', 'modified', 'renamed.txt', null],
      ['unstaged', 'renamed', 'ita-new.txt', 'ita-old.txt'],
      ['staged', 'copied', 'copy.txt', 'orig.txt'],
    ]);
    // Fingerprints: staged = HEAD + index object ids and modes; unstaged = index id + modes (stamp added later).
    expect(scanned[0]?.fingerprint).toBe(`s:${H1}:100644:${H2}:100644`);
    expect(scanned[1]?.fingerprint).toBe(`u:${H2}:100644:100644`);
  });
});

function Z(): string {
  return '0000000000000000000000000000000000000000';
}
