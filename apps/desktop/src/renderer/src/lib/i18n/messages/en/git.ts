import type { GitFileChange } from '@termhub/shared';

/** English messages: git (source catalog; fr/git.ts must have the same shape). */
export const git = {
  // lib/git-status.ts
  detached: 'detached',
  detachedAt: (oid: string) => `detached @${oid}`,
  noCommits: (branch: string) => `${branch} (no commits)`,
  changed: (n: number) => `${n} changed`,
  untracked: (n: number) => `${n} untracked`,
  staged: (n: number) => `${n} staged`,
  unstaged: (n: number) => `${n} unstaged`,
  conflicted: (n: number) => `${n} conflicted`,
  clean: 'clean',
  sync: {
    none: 'no upstream',
    gone: 'upstream gone',
    upToDate: 'up to date',
  },
  syncDescription: {
    detachedNone: 'Detached HEAD: no upstream',
    none: 'No upstream configured',
    gone: (upstream: string) => `Upstream ${upstream} is gone (as of your last fetch)`,
    upToDate: (upstream: string) => `Up to date with ${upstream} (as of your last fetch)`,
    tracking: (ahead: number, behind: number, upstream: string) =>
      `${ahead} ahead, ${behind} behind ${upstream} (as of your last fetch)`,
  },
  tooltip: {
    failed: (message: string) => `Git status failed: ${message}`,
    checking: 'Checking Git status…',
    unavailable: (reason: string) => `Git unavailable: ${reason}`,
    notRepository: 'Not a Git repository',
    missing: 'Folder not found',
    branch: (label: string) => `Branch: ${label}`,
    mainBranch: (name: string) => `Main branch: ${name}`,
    notDetected: 'not detected',
    workingTreeClean: 'Working tree clean',
    changedDetail: (changed: number, staged: number, unstaged: number, conflicted: number, untracked: number) =>
      `${changed} changed (${staged} staged, ${unstaged} unstaged` +
      `${conflicted > 0 ? `, ${conflicted} conflicted` : ''}), ` +
      `${untracked} untracked`,
    repository: (root: string) => `Repository: ${root}`,
    readOnly: 'Read-only: TermHub never commits, pushes, pulls or fetches.',
  },
  ago: {
    justNow: 'just now',
    seconds: (n: number) => `${n} s ago`,
    minutes: (n: number) => `${n} min ago`,
    hours: (n: number) => `${n} h ago`,
  },
  fileKind: {
    modified: 'Modified',
    added: 'Added',
    deleted: 'Deleted',
    renamed: 'Renamed',
    copied: 'Copied',
    'type-changed': 'Type changed',
    unmerged: 'Conflicted',
    untracked: 'Untracked',
  } satisfies Record<GitFileChange['kind'], string>,

  // components/git/GitStatusSegment.tsx
  segment: {
    error: 'Git error',
    loading: 'Git…',
    notRepository: 'Not a Git repository',
    missing: 'Folder not found',
    unavailable: 'Git unavailable',
  },

  // components/git/GitPanel.tsx
  panel: {
    description: 'Read-only repository status of the project folder.',
    refresh: 'Refresh',
    viewAllChanges: 'View all changes',
    checked: (ago: string) => `checked ${ago}`,
    readFailed: (message: string) => `Could not read the Git status: ${message}`,
    checking: 'Checking Git status…',
    notRepository: 'Not a Git repository.',
    missing: 'The project folder no longer exists.',
    unavailable: (reason: string) => `Git unavailable: ${reason}`,
    failed: (reason: string) => `Git status failed: ${reason}`,
    branch: 'Branch',
    clean: 'Clean',
    modified: 'Modified',
    mainBranch: 'Main branch',
    notDetected: 'not detected',
    upstream: 'Upstream',
    upstreamNone: 'none',
    changes: 'Changes',
    workingTreeClean: 'Working tree clean.',
    changedFiles: 'Changed files',
    truncated: (shown: number, total: number) => `Showing the first ${shown} of ${total} changed files.`,
    stagedTitle: 'Staged (index differs from HEAD)',
    stagedBadge: 'staged',
    unstagedTitle: 'Unstaged (working tree differs from the index)',
    unstagedBadge: 'unstaged',
  },
};
