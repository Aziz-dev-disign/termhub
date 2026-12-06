import type { SessionStatus, TermHubSession, TmuxSessionInfo } from '@termhub/shared';
import { LIVE_SESSION_STATUSES, type PaneTarget } from '@termhub/shared/constants';

/**
 * Pure helpers deriving what a pane shows from its target, the session
 * listing and its terminal-layer state. No store access (unit-tested).
 */

export type PaneViewState = 'empty' | 'attaching' | 'attached' | 'detached' | 'exited' | 'ended' | 'error';

/** Minimal view of a pane's terminal state (see terminal-store `PaneClient`). */
export interface PaneClientView {
  sessionName: string | null;
  client: { clientId: string; sessionName: string } | null;
  status: 'idle' | 'attaching' | 'attached' | 'detached' | 'exited' | 'ended' | 'error';
  suspended: boolean;
}

export interface ResolvedPaneTarget {
  record: TermHubSession | null;
  unlinked: TmuxSessionInfo | null;
  /** tmux session the target designates now (null for an empty pane / unknown record). */
  tmuxName: string | null;
  /** The tmux session exists per the latest listing; null while no listing was received. */
  live: boolean | null;
}

export interface ListingSnapshot {
  sessions: readonly TermHubSession[];
  unlinked: readonly TmuxSessionInfo[];
  loaded: boolean;
}

const LIVE = new Set<SessionStatus>(LIVE_SESSION_STATUSES);

export function resolvePaneTarget(target: PaneTarget, listing: ListingSnapshot): ResolvedPaneTarget {
  if (target.kind === 'session') {
    const record = listing.sessions.find((s) => s.id === target.sessionId) ?? null;
    if (!record) return { record: null, unlinked: null, tmuxName: null, live: listing.loaded ? false : null };
    return { record, unlinked: null, tmuxName: record.tmuxSessionName, live: LIVE.has(record.status) };
  }
  if (target.kind === 'unlinked') {
    const unlinked = listing.unlinked.find((u) => u.name === target.tmuxName) ?? null;
    return { record: null, unlinked, tmuxName: target.tmuxName, live: listing.loaded ? unlinked !== null : null };
  }
  return { record: null, unlinked: null, tmuxName: null, live: null };
}

/** `data-pane-state` of a pane. */
export function paneViewState(
  target: PaneTarget,
  resolved: ResolvedPaneTarget,
  pane: PaneClientView | undefined,
): PaneViewState {
  if (target.kind === 'empty') return 'empty';
  if (pane?.client) return pane.status === 'attaching' ? 'attaching' : 'attached';
  if (pane?.status === 'attaching') return 'attaching';
  if (resolved.live === false) return 'ended';
  // The terminal state only describes the pane's current tmux name.
  const own = pane && pane.sessionName === resolved.tmuxName ? pane : undefined;
  switch (own?.status) {
    case 'ended':
      return 'ended';
    case 'exited':
      return 'exited';
    case 'error':
      return 'error';
    default:
      return 'detached';
  }
}

/**
 * Whether the workspace should (re-)attach a VISIBLE pane whose target is
 * live under `tmuxName`. Never re-attaches after a user Detach, a client exit
 * or a failed attach for the same tmux session (no retry loop); `force` is an
 * explicit user request (open / select / Attach).
 */
export function shouldAttach(pane: PaneClientView | undefined, tmuxName: string, force: boolean): boolean {
  if (!pane) return true;
  const busyWithIt =
    !pane.suspended &&
    pane.sessionName === tmuxName &&
    (pane.status === 'attaching' || (pane.status === 'attached' && pane.client?.sessionName === tmuxName));
  if (busyWithIt) return false;
  if (force || pane.suspended) return true;
  return pane.sessionName !== tmuxName;
}
