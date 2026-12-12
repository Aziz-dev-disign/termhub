import type { ChangesListing, DiffHunk } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import { isDiffOutdated, reconcileSelection } from './changes-selection';
import {
  absolutePath,
  baseAttribute,
  baseLabel,
  canReveal,
  diffBase,
  diffSummary,
  formatBytes,
  formatLineNumber,
  gutterDigits,
  hunkCopyText,
  lineDisplayText,
  lineType,
} from './diff-display';

const HUNK: DiffHunk = {
  header: '@@ -10,3 +10,3 @@ function boot()',
  oldStart: 10,
  oldLines: 3,
  newStart: 10,
  newLines: 3,
  lines: [
    { t: ' ', old: 10, new: 10, text: '  const a = 1;' },
    { t: '-', old: 11, new: null, text: '  const b = 2;' },
    { t: '+', old: null, new: 11, text: '  const b = 3;' },
    { t: '+', old: null, new: 1234, text: 'long', cut: true },
    { t: '\\', text: '\\ No newline at end of file' },
  ],
};

describe('diff display', () => {
  it('copies a hunk without +/- prefixes nor "No newline" markers', () => {
    expect(hunkCopyText(HUNK)).toBe('  const a = 1;\n  const b = 2;\n  const b = 3;\nlong');
    expect(hunkCopyText({ lines: [] })).toBe('');
  });

  it('formats line numbers and gutter widths', () => {
    expect(formatLineNumber(null)).toBe('');
    expect(formatLineNumber(undefined)).toBe('');
    expect(formatLineNumber(42)).toBe('42');
    expect(gutterDigits([HUNK])).toBe(4);
    expect(gutterDigits([])).toBe(2);
  });

  it('marks cut lines and types lines', () => {
    expect(lineDisplayText(HUNK.lines[3]!)).toBe('long…');
    expect(lineDisplayText(HUNK.lines[0]!)).toBe('  const a = 1;');
    expect(HUNK.lines.map(lineType)).toEqual(['context', 'removed', 'added', 'added', 'no-newline']);
  });

  it('labels the base of the comparison', () => {
    expect(baseLabel({ kind: 'index-vs-head', headOid: 'abcdef1234567' })).toEqual({ key: 'indexVsHead', oid: 'abcdef1' });
    expect(baseLabel({ kind: 'index-vs-head', headOid: null })).toEqual({ key: 'indexVsEmpty' });
    expect(baseLabel({ kind: 'worktree-vs-index' })).toEqual({ key: 'worktreeVsIndex' });
    expect(baseLabel({ kind: 'untracked' })).toEqual({ key: 'untracked' });
    expect(baseAttribute({ kind: 'untracked' })).toBe('untracked');
    expect(baseAttribute(null)).toBeUndefined();
  });

  it('summarizes a diff and finds its base', () => {
    expect(diffSummary([HUNK])).toEqual({ added: 2, deleted: 1, hunks: 1 });
    const id = { scanId: 's', entryId: 'e0', fingerprint: 'f', checkedAt: 0 };
    expect(diffBase({ ...id, kind: 'binary', base: { kind: 'worktree-vs-index' } })).toEqual({ kind: 'worktree-vs-index' });
    expect(diffBase({ ...id, kind: 'conflict', conflict: 'both-added' })).toBeNull();
    expect(diffBase(null)).toBeNull();
  });

  it('reveal is disabled for files not on disk; absolute paths join the root', () => {
    expect(canReveal({ kind: 'modified', conflict: null })).toBe(true);
    expect(canReveal({ kind: 'deleted', conflict: null })).toBe(false);
    expect(canReveal({ kind: 'unmerged', conflict: 'both-deleted' })).toBe(false);
    expect(canReveal({ kind: 'unmerged', conflict: 'deleted-by-them' })).toBe(true);
    expect(absolutePath('/repo', 'src/a.ts')).toBe('/repo/src/a.ts');
    expect(absolutePath('/', 'a.ts')).toBe('/a.ts');
  });

  it('formats sizes', () => {
    expect(formatBytes(null)).toBeNull();
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(50 * 1024 * 1024)).toBe('50 MB');
  });
});

describe('selection across refreshes', () => {
  const listing = (fingerprint: string): ChangesListing => ({
    state: 'repository',
    projectId: 'p',
    scanId: 's',
    root: '/r',
    branch: 'main',
    headOid: null,
    detached: false,
    initial: true,
    entries: [
      { id: 'e0', area: 'staged', kind: 'added', path: 'a', originalPath: null, conflict: null, lines: null, binary: null, fingerprint },
    ],
    counts: { conflicted: 0, staged: 1, unstaged: 0, untracked: 0 },
    totals: { added: 0, deleted: 0 },
    lineCounts: 'partial',
    truncated: false,
    checkedAt: 0,
  });

  it('keeps, refetches or drops the selection', () => {
    const key = { area: 'staged', path: 'a' } as const;
    expect(reconcileSelection(null, null, listing('f'))).toEqual({ selected: null, gone: false, diff: 'clear' });
    expect(reconcileSelection(key, 'f', listing('f'))).toEqual({ selected: key, gone: false, diff: 'keep' });
    expect(reconcileSelection(key, 'f', listing('g'))).toEqual({ selected: key, gone: false, diff: 'refetch' });
    expect(reconcileSelection(key, null, listing('f'))).toEqual({ selected: key, gone: false, diff: 'refetch' });
    expect(reconcileSelection({ area: 'unstaged', path: 'a' }, 'f', listing('f'))).toEqual({
      selected: null,
      gone: true,
      diff: 'clear',
    });
    expect(reconcileSelection(key, 'f', { state: 'not-repository', projectId: 'p', checkedAt: 0 }).gone).toBe(true);
  });

  it('tells when a diff is outdated', () => {
    expect(isDiffOutdated('f', { fingerprint: 'f' })).toBe(false);
    expect(isDiffOutdated('f', { fingerprint: 'g' })).toBe(true);
    expect(isDiffOutdated(null, { fingerprint: 'g' })).toBe(false);
    expect(isDiffOutdated('f', null)).toBe(false);
  });
});
