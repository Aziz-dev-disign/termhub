import type { GitFileChange, GitStatus, GitStatusRequest } from '@termhub/shared';

import type { Messages } from './i18n/messages';

/** Texts used by the labels below (`m.git`); passed in so the helpers stay pure. */
export type GitMessages = Messages['git'];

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
export function branchLabel(status: RepoStatus, m: GitMessages): string {
  if (status.detached || status.branch === null) {
    const oid = shortOid(status.headOid);
    return oid ? m.detachedAt(oid) : m.detached;
  }
  return status.initial ? m.noCommits(status.branch) : status.branch;
}

/** "3 changed · 2 untracked", "3 changed", "2 untracked", or "clean". */
export function countsLabel(status: RepoStatus, m: GitMessages): string {
  const parts: string[] = [];
  if (status.counts.changed > 0) parts.push(m.changed(status.counts.changed));
  if (status.counts.untracked > 0) parts.push(m.untracked(status.counts.untracked));
  return parts.length > 0 ? parts.join(' · ') : m.clean;
}

/** Compact sync text: "↑2 ↓1", "up to date", "no upstream", "upstream gone". */
export function syncLabel(status: RepoStatus, m: GitMessages): string {
  const { sync } = status;
  if (sync.state === 'none') return m.sync.none;
  if (sync.state === 'gone') return m.sync.gone;
  if (sync.ahead === 0 && sync.behind === 0) return m.sync.upToDate;
  const parts: string[] = [];
  if (sync.ahead > 0) parts.push(`↑${sync.ahead}`);
  if (sync.behind > 0) parts.push(`↓${sync.behind}`);
  return parts.join(' ');
}

/** Long sync sentence (tooltip / panel). Always says the numbers come from the last fetch. */
export function syncDescription(status: RepoStatus, m: GitMessages): string {
  const { sync } = status;
  const t = m.syncDescription;
  if (sync.state === 'none') return status.detached ? t.detachedNone : t.none;
  if (sync.state === 'gone') return t.gone(sync.upstream);
  if (sync.ahead === 0 && sync.behind === 0) return t.upToDate(sync.upstream);
  return t.tracking(sync.ahead, sync.behind, sync.upstream);
}

/** Multi-line tooltip of the status bar segment. */
export function gitTooltip(status: GitStatus | null, error: GitFetchError | null, m: GitMessages): string {
  const t = m.tooltip;
  // `error.message` is shown as given: the caller passes it already localized.
  if (!status) return error ? t.failed(error.message) : t.checking;
  switch (status.state) {
    case 'unavailable':
      return t.unavailable(status.reason);
    case 'not-repository':
      return `${t.notRepository}\n${status.directory}`;
    case 'missing':
      return `${t.missing}\n${status.directory}`;
    case 'error':
      return `${t.failed(status.reason)}\n${status.directory}`;
    case 'repository': {
      const { counts } = status;
      const lines = [
        t.branch(branchLabel(status, m)),
        t.mainBranch(status.mainBranch ?? t.notDetected),
        syncDescription(status, m),
        status.clean
          ? t.workingTreeClean
          : t.changedDetail(counts.changed, counts.staged, counts.unstaged, counts.conflicted, counts.untracked),
        t.repository(status.root),
        t.readOnly,
      ];
      return lines.join('\n');
    }
  }
}

/** "just now", "12 s ago", "3 min ago", "2 h ago". */
export function checkedAgo(checkedAt: number, now: number, m: GitMessages): string {
  const seconds = Math.max(0, Math.floor((now - checkedAt) / 1000));
  if (seconds < 2) return m.ago.justNow;
  if (seconds < 60) return m.ago.seconds(seconds);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return m.ago.minutes(minutes);
  return m.ago.hours(Math.floor(minutes / 60));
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

/** Letter (Git's porcelain letter, not translated) and tone of a file change; label: `m.git.fileKind`. */
export const FILE_KIND_META: Record<GitFileChange['kind'], { letter: string; tone: string }> = {
  modified: { letter: 'M', tone: 'text-warning' },
  added: { letter: 'A', tone: 'text-success' },
  deleted: { letter: 'D', tone: 'text-destructive' },
  renamed: { letter: 'R', tone: 'text-info' },
  copied: { letter: 'C', tone: 'text-info' },
  'type-changed': { letter: 'T', tone: 'text-warning' },
  unmerged: { letter: 'U', tone: 'text-destructive' },
  untracked: { letter: '?', tone: 'text-muted-foreground' },
};
