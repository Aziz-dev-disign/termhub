import type { ChangeArea, ChangeKind, ConflictType } from '@termhub/shared';

import type { FilterKind } from '../../../changes-filter';
import { enPlural } from '../../plural';

/** English messages: changes — File Changes Explorer (source catalog; fr/changes.ts must have the same shape). */
export const changes = {
  title: 'Changes',
  label: 'File changes',
  readOnly: 'Read-only',
  readOnlyTitle: 'TermHub only reads the repository: it never stages, commits or modifies a file.',

  areas: {
    conflicted: 'Conflicts',
    staged: 'Staged',
    unstaged: 'Unstaged',
    untracked: 'Untracked',
  } satisfies Record<ChangeArea, string>,
  areaTitles: {
    conflicted: 'Unmerged paths (merge, rebase or cherry-pick in progress)',
    staged: 'In the index: differs from HEAD',
    unstaged: 'In the working tree: differs from the index',
    untracked: 'Not tracked by Git',
  } satisfies Record<ChangeArea, string>,
  filters: {
    modified: 'Modified',
    added: 'Added',
    deleted: 'Deleted',
    renamed: 'Renamed',
    untracked: 'Untracked',
    conflict: 'Conflict',
  } satisfies Record<FilterKind, string>,
  kinds: {
    modified: 'Modified',
    added: 'Added',
    deleted: 'Deleted',
    renamed: 'Renamed',
    copied: 'Copied',
    'type-changed': 'Type changed',
    untracked: 'Untracked',
    unmerged: 'Conflicted',
  } satisfies Record<ChangeKind, string>,
  conflicts: {
    'both-modified': 'Both modified',
    'both-added': 'Both added',
    'both-deleted': 'Both deleted',
    'added-by-us': 'Added by us',
    'added-by-them': 'Added by them',
    'deleted-by-us': 'Deleted by us',
    'deleted-by-them': 'Deleted by them',
  } satisfies Record<ConflictType, string>,

  toolbar: {
    label: 'Changes toolbar',
    project: 'Project',
    branch: (name: string) => `Branch ${name}`,
    detached: 'detached HEAD',
    detachedAt: (oid: string) => `detached @${oid}`,
    initial: 'no commits yet',
    head: 'HEAD commit',
    files: (n: number) => `${n} ${enPlural(n, 'file', 'files')}`,
    partial: 'partial',
    partialTitle: 'Some line counts are unknown (binary files, or untracked files beyond the counting budget).',
    linesUnavailable: 'line counts unavailable',
    refresh: 'Refresh',
    refreshTitle: 'Read the repository again now',
    refreshing: 'Refreshing…',
    refreshed: 'Changes refreshed',
  },

  search: {
    label: 'Filter files by name or path',
    placeholder: 'Filter by name or path…',
    clear: 'Clear the search',
  },
  filterBar: {
    label: 'Filter by change type',
    clear: 'Clear filters',
  },

  list: {
    label: 'Changed files',
    noMatch: 'No file matches the search or filters.',
    renamedFrom: (original: string) => `from ${original}`,
    lines: (added: number, deleted: number) => `${added} added, ${deleted} deleted ${enPlural(added + deleted, 'line', 'lines')}`,
    binary: 'binary',
    linesUnknown: 'Line count unknown',
    collapse: (area: string) => `Collapse ${area}`,
    expand: (area: string) => `Expand ${area}`,
    groupCount: (n: number) => `${n} ${enPlural(n, 'file', 'files')}`,
    keyboardHint: '↑↓ select · ↵ diff · Esc back',
  },

  banners: {
    refreshFailed: (time: string) => `Last refresh failed — showing data from ${time}.`,
    refreshFailedDetail: (reason: string) => `Reason: ${reason}`,
    retry: 'Retry',
    truncated: (shown: number, total: number) =>
      `Showing the first ${shown} of ${total} changes. Counts are complete; use the search to find other files.`,
    selectionGone: 'The selected file is no longer in the list (committed, reverted or deleted).',
    dismiss: 'Dismiss',
  },

  states: {
    noProject: {
      title: 'No project selected',
      description: 'Select a project to see its changed files.',
    },
    noProjects: {
      title: 'No project yet',
      description: 'Add a project to explore the changes of its Git repository.',
    },
    loading: 'Reading the repository…',
    clean: {
      title: 'No changes',
      description: 'The working tree and the index match HEAD.',
    },
    notRepository: {
      title: 'Not a Git repository',
      description: 'The Changes view supports Git repositories only.',
    },
    missing: {
      title: 'Folder not found',
      description: 'The project folder no longer exists.',
    },
    unavailable: {
      title: 'Git unavailable',
      description: (reason: string) => `Git could not be run: ${reason}`,
    },
    error: {
      title: 'Could not read the changes',
      description: (reason: string) => reason,
    },
    retry: 'Try again',
  },

  diff: {
    label: 'Diff',
    noSelection: {
      title: 'No file selected',
      description: 'Select a file in the list to see its diff.',
    },
    base: {
      indexVsHead: (oid: string) => `Index ↔ HEAD (${oid})`,
      indexVsEmpty: 'Index ↔ empty tree (no commits yet)',
      worktreeVsIndex: 'Working tree ↔ Index',
      untracked: 'New file (untracked)',
    },
    baseTitle: 'What this diff compares',
    renamed: (original: string, path: string) => `${original} → ${path}`,
    copiedFrom: (original: string, path: string) => `copied: ${original} → ${path}`,
    updating: 'Updating… the file changed since this diff was read.',
    loading: 'Loading diff…',
    copy: 'Copy',
    copyMenu: 'Copy the path',
    copyRelative: 'Relative path',
    copyAbsolute: 'Absolute path',
    copied: 'Copied',
    copyFailed: 'Could not copy to the clipboard.',
    reveal: 'Reveal in Finder',
    revealNotOnDisk: 'The file is not on disk.',
    revealFailed: (message: string) => `Could not reveal the file: ${message}`,
    copyHunk: 'Copy hunk',
    copyHunkTitle: 'Copy the lines of this hunk, without the +/− markers',
    hunkCopied: 'Hunk copied',
    previous: 'Previous file',
    next: 'Next file',
    lines: (added: number, deleted: number) => `+${added} −${deleted}`,
    oldLine: 'Old line',
    newLine: 'New line',
    noNewline: 'No newline at end of file',
    cutLine: 'Line shortened: too long to show',
    modeChange: (from: string, to: string) => `File mode changed: ${from} → ${to}`,
    symlink: 'Symbolic link: the diff shows its target path.',
    typeChanged: 'Type changed (e.g. file ↔ symbolic link): shown as a removal then an addition.',
    lossy: 'Not valid UTF-8: some characters were replaced.',
    truncated: (lines: number) => `Diff truncated: only the first ${lines} lines are shown.`,
    noContentChange: 'No content change.',
    binary: {
      title: 'Binary file',
      description: 'Binary content is not shown.',
    },
    tooLarge: {
      title: 'File too large to show',
      description: (size: string | null) =>
        size ? `The diff (${size}) is beyond the display limit.` : 'The diff is beyond the display limit.',
    },
    conflict: {
      title: (type: string) => `Conflict: ${type}`,
      description: 'Conflicts have no diff here yet. Resolve them in your editor or terminal; TermHub does not change the file.',
    },
    error: {
      title: 'Could not show the diff',
      description: (reason: string) => reason,
    },
    failed: (message: string) => `Could not load the diff: ${message}`,
    staleRetry: 'The file kept changing while it was read. Refresh to try again.',
    retry: 'Retry',
  },
};
