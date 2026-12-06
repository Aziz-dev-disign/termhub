import type { GitRepositoryStatus, GitStatus } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import {
  branchLabel,
  checkedAgo,
  countsLabel,
  gitDataAttributes,
  gitKey,
  gitRequest,
  gitTooltip,
  gitViewState,
  syncDescription,
  syncLabel,
} from './git-status';

function repo(over: Partial<GitRepositoryStatus> = {}): GitRepositoryStatus {
  return {
    state: 'repository',
    directory: '/r',
    root: '/r',
    branch: 'feature/x',
    headOid: '0123456789abcdef',
    detached: false,
    initial: false,
    mainBranch: 'main',
    sync: { state: 'tracking', upstream: 'origin/feature/x', ahead: 2, behind: 1 },
    clean: false,
    counts: { changed: 3, staged: 1, unstaged: 2, untracked: 2, conflicted: 0 },
    files: [],
    filesTruncated: false,
    checkedAt: 1_000,
    ...over,
  };
}

describe('keys and requests', () => {
  it('builds keys and never sends a path', () => {
    expect(gitKey({ kind: 'project', projectId: 'p' })).toBe('project:p');
    expect(gitKey({ kind: 'session', sessionId: 's' })).toBe('session:s');
    expect(gitRequest({ kind: 'project', projectId: 'p' }, false)).toEqual({ projectId: 'p' });
    expect(gitRequest({ kind: 'session', sessionId: 's' }, true)).toEqual({ sessionId: 's', force: true });
  });
});

describe('labels', () => {
  it('branch: name, detached with short oid, initial commit', () => {
    expect(branchLabel(repo())).toBe('feature/x');
    expect(branchLabel(repo({ branch: null, detached: true }))).toBe('detached @0123456');
    expect(branchLabel(repo({ branch: null, detached: true, headOid: null }))).toBe('detached');
    expect(branchLabel(repo({ initial: true, headOid: null }))).toBe('feature/x (no commits)');
  });

  it('counts', () => {
    expect(countsLabel(repo())).toBe('3 changed · 2 untracked');
    expect(countsLabel(repo({ counts: { changed: 0, staged: 0, unstaged: 0, untracked: 1, conflicted: 0 } }))).toBe(
      '1 untracked',
    );
    expect(countsLabel(repo({ clean: true, counts: { changed: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 } }))).toBe(
      'clean',
    );
  });

  it('sync', () => {
    expect(syncLabel(repo())).toBe('↑2 ↓1');
    expect(syncLabel(repo({ sync: { state: 'tracking', upstream: 'o/m', ahead: 0, behind: 4 } }))).toBe('↓4');
    expect(syncLabel(repo({ sync: { state: 'tracking', upstream: 'o/m', ahead: 0, behind: 0 } }))).toBe('up to date');
    expect(syncLabel(repo({ sync: { state: 'none' } }))).toBe('no upstream');
    expect(syncLabel(repo({ sync: { state: 'gone', upstream: 'o/m' } }))).toBe('upstream gone');
    expect(syncDescription(repo())).toContain('as of your last fetch');
  });

  it('checkedAgo', () => {
    expect(checkedAgo(10_000, 10_500)).toBe('just now');
    expect(checkedAgo(10_000, 22_000)).toBe('12 s ago');
    expect(checkedAgo(0, 3 * 60_000)).toBe('3 min ago');
    expect(checkedAgo(0, 2 * 3_600_000)).toBe('2 h ago');
    expect(checkedAgo(5_000, 1_000)).toBe('just now');
  });

  it('tooltip covers every state and mentions the main branch', () => {
    expect(gitTooltip(repo(), null)).toContain('Main branch: main');
    expect(gitTooltip(repo({ mainBranch: null }), null)).toContain('Main branch: not detected');
    expect(gitTooltip({ state: 'unavailable', reason: 'git not found', checkedAt: 1 }, null)).toBe(
      'Git unavailable: git not found',
    );
    expect(gitTooltip(null, null)).toBe('Checking Git status…');
    expect(gitTooltip(null, { code: 'X', message: 'boom' })).toContain('boom');
  });
});

describe('data attributes', () => {
  it('view state', () => {
    expect(gitViewState(null, null)).toBe('loading');
    expect(gitViewState(null, { code: 'X', message: 'm' })).toBe('error');
    const notRepo: GitStatus = { state: 'not-repository', directory: '/d', checkedAt: 1 };
    expect(gitViewState(notRepo, { code: 'X', message: 'm' })).toBe('not-repository');
  });

  it('repository attributes, tracking', () => {
    expect(gitDataAttributes(repo(), null, true)).toEqual({
      'data-git-state': 'repository',
      'data-loading': 'true',
      'data-branch': 'feature/x',
      'data-detached': 'false',
      'data-clean': 'false',
      'data-changed': '3',
      'data-untracked': '2',
      'data-sync': 'tracking',
      'data-ahead': '2',
      'data-behind': '1',
    });
  });

  it('detached / no upstream: empty branch, no ahead/behind', () => {
    const attrs = gitDataAttributes(repo({ branch: null, detached: true, sync: { state: 'none' } }), null, false);
    expect(attrs['data-branch']).toBe('');
    expect(attrs['data-detached']).toBe('true');
    expect(attrs['data-sync']).toBe('none');
    expect(attrs['data-ahead']).toBeUndefined();
    expect(attrs['data-behind']).toBeUndefined();
  });

  it('non-repository states carry only the state', () => {
    expect(gitDataAttributes({ state: 'missing', directory: '/d', checkedAt: 1 }, null, false)).toEqual({
      'data-git-state': 'missing',
      'data-loading': 'false',
    });
  });
});
