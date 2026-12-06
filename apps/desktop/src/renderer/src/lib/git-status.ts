import type { GitFileChange, GitStatus, GitStatusRequest } from '@termhub/shared';

/**
 * Pure helpers for the READ-ONLY Git status (Phase 7): request keys and the
 * labels / data attributes shown by the status bar segment and the project
 * view Git panel. No React, no IPC.
 */

/** What to inspect. The renderer never sends a path: Main resolves the directory. */
export type GitTarget = { kind: 'project'; projectId: string } | { kind: 'session'; sessionId: string };

/** Store key of a target (`project:<id>` / `session:<id>`). */
export function gitKey(target: GitTarget): string {
  return target.kind === 'project' ? `project:${target.projectId}` : `session:${target.sessionId}`;
}

export function gitRequest(target: GitTarget, force: boolean): GitStatusRequest {
  const base = target.kind === 'project' ? { projectId: target.projectId } : { sessionId: target.sessionId };
  return force ? { ...base, force: true } : base;
}

/** An IPC-level failure (not a Git state): preload missing, unknown id, transport error. */
export interface GitFetchError {
  code: string;
  message: string;
}

/** Displayed state: a GitStatus state, or `loading` (nothing known yet) / `error` (IPC failure). */
export type GitViewState = GitStatus['state'] | 'loading';

export function gitViewState(status: GitStatus | null, error: GitFetchError | null): GitViewState {
  if (status) return status.state;
  if (error) return 'error';
  return 'loading';
}

const SHORT_OID = 7;

export function shortOid(oid: string | null): string | null {
  return oid ? oid.slice(0, SHORT_OID) : null;
}

type RepoStatus = Extract<GitStatus, { state: 'repository' }>;

/** "main", "detached @abc1234", "detached", or "main (no commits)". */
export function branchLabel(status: RepoStatus): string {
  if (status.detached || status.branch === null) {
    const oid = shortOid(status.headOid);
    return oid ? `detached @${oid}` : 'detached';
  }
  return status.initial ? `${status.branch} (no commits)` : status.branch;
}

/** "3 changed · 2 untracked", "3 changed", "2 untracked", or "clean". */
export function countsLabel(status: RepoStatus): string {
  const parts: string[] = [];
  if (status.counts.changed > 0) parts.push(`${status.counts.changed} changed`);
  if (status.counts.untracked > 0) parts.push(`${status.counts.untracked} untracked`);
  return parts.length > 0 ? parts.join(' · ') : 'clean';
}

/** Compact sync text: "↑2 ↓1", "up to date", "no upstream", "upstream gone". */
export function syncLabel(status: RepoStatus): string {
  const { sync } = status;
  if (sync.state === 'none') return 'no upstream';
  if (sync.state === 'gone') return 'upstream gone';
  if (sync.ahead === 0 && sync.behind === 0) return 'up to date';
  const parts: string[] = [];
  if (sync.ahead > 0) parts.push(`↑${sync.ahead}`);
  if (sync.behind > 0) parts.push(`↓${sync.behind}`);
  return parts.join(' ');
}

/** Long sync sentence (tooltip / panel). Always says the numbers come from the last fetch. */
export function syncDescription(status: RepoStatus): string {
  const { sync } = status;
  if (sync.state === 'none') return status.detached ? 'Detached HEAD: no upstream' : 'No upstream configured';
  if (sync.state === 'gone') return `Upstream ${sync.upstream} is gone (as of your last fetch)`;
  if (sync.ahead === 0 && sync.behind === 0) return `Up to date with ${sync.upstream} (as of your last fetch)`;
  return `${sync.ahead} ahead, ${sync.behind} behind ${sync.upstream} (as of your last fetch)`;
}

/** Multi-line tooltip of the status bar segment. */
export function gitTooltip(status: GitStatus | null, error: GitFetchError | null): string {
  if (!status) return error ? `Git status failed: ${error.message}` : 'Checking Git status…';
  switch (status.state) {
    case 'unavailable':
      return `Git unavailable: ${status.reason}`;
    case 'not-repository':
      return `Not a Git repository\n${status.directory}`;
    case 'missing':
      return `Folder not found\n${status.directory}`;
    case 'error':
      return `Git status failed: ${status.reason}\n${status.directory}`;
    case 'repository': {
      const lines = [
        `Branch: ${branchLabel(status)}`,
        `Main branch: ${status.mainBranch ?? 'not detected'}`,
        syncDescription(status),
        status.clean
          ? 'Working tree clean'
          : `${status.counts.changed} changed (${status.counts.staged} staged, ${status.counts.unstaged} unstaged` +
            `${status.counts.conflicted > 0 ? `, ${status.counts.conflicted} conflicted` : ''}), ` +
            `${status.counts.untracked} untracked`,
        `Repository: ${status.root}`,
        'Read-only: TermHub never commits, pushes, pulls or fetches.',
      ];
      return lines.join('\n');
    }
  }
}

/** "just now", "12 s ago", "3 min ago", "2 h ago". */
export function checkedAgo(checkedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - checkedAt) / 1000));
  if (seconds < 2) return 'just now';
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

/** `data-*` attributes shared by `statusbar-git` and `git-panel` (QA contract). */
export function gitDataAttributes(
  status: GitStatus | null,
  error: GitFetchError | null,
  loading: boolean,
): Record<string, string | undefined> {
  const attrs: Record<string, string | undefined> = {
    'data-git-state': gitViewState(status, error),
    'data-loading': loading ? 'true' : 'false',
  };
  if (status?.state !== 'repository') return attrs;
  const { sync } = status;
  return {
    ...attrs,
    'data-branch': status.branch ?? '',
    'data-detached': String(status.detached),
    'data-clean': String(status.clean),
    'data-changed': String(status.counts.changed),
    'data-untracked': String(status.counts.untracked),
    'data-sync': sync.state,
    'data-ahead': sync.state === 'tracking' ? String(sync.ahead) : undefined,
    'data-behind': sync.state === 'tracking' ? String(sync.behind) : undefined,
  };
}

export const FILE_KIND_META: Record<GitFileChange['kind'], { letter: string; label: string; tone: string }> = {
  modified: { letter: 'M', label: 'Modified', tone: 'text-warning' },
  added: { letter: 'A', label: 'Added', tone: 'text-success' },
  deleted: { letter: 'D', label: 'Deleted', tone: 'text-destructive' },
  renamed: { letter: 'R', label: 'Renamed', tone: 'text-info' },
  copied: { letter: 'C', label: 'Copied', tone: 'text-info' },
  'type-changed': { letter: 'T', label: 'Type changed', tone: 'text-warning' },
  unmerged: { letter: 'U', label: 'Conflicted', tone: 'text-destructive' },
  untracked: { letter: '?', label: 'Untracked', tone: 'text-muted-foreground' },
};
