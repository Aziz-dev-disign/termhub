import type { TermHubSession, TmuxSessionInfo } from '@termhub/shared';
import type { PaneTarget } from '@termhub/shared/constants';

import { paneViewState, resolvePaneTarget, type PaneViewState } from '@renderer/lib/pane-state';
import { activePane } from '@renderer/lib/workspace-layout';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useTerminalStore, type PaneClient } from '@renderer/stores/terminal-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

export interface ShownSession {
  /** The TermHub session of the active pane, if its target is a session with a record. */
  record: TermHubSession | null;
  /** The unlinked managed tmux session of the active pane, while it exists. */
  unlinked: TmuxSessionInfo | null;
  /** tmux name the active pane is about (null: no pane, empty pane, unknown record). */
  tmuxName: string | null;
}

export interface PaneSession extends ShownSession {
  paneId: string;
  target: PaneTarget;
  /** The tmux session exists per the latest listing (null: no listing yet / empty pane). */
  live: boolean | null;
  /** Terminal-layer state of the pane, when it has one. */
  client: PaneClient | undefined;
  state: PaneViewState;
}

const NONE: ShownSession = { record: null, unlinked: null, tmuxName: null };

/** What a given pane shows (target resolved against the listing + its client state). */
export function usePaneSession(paneId: string, target: PaneTarget): PaneSession {
  const sessions = useSessionsStore((s) => s.sessions);
  const unlinked = useSessionsStore((s) => s.unlinked);
  const loaded = useSessionsStore((s) => s.loaded);
  const client = useTerminalStore((s) => s.panes[paneId]);
  const resolved = resolvePaneTarget(target, { sessions, unlinked, loaded });
  return {
    paneId,
    target,
    record: resolved.record,
    unlinked: resolved.unlinked,
    tmuxName: resolved.tmuxName,
    live: resolved.live,
    client,
    state: paneViewState(target, resolved, client),
  };
}

const EMPTY_TARGET: PaneTarget = { kind: 'empty' };

/**
 * The ACTIVE pane's session (what the SessionInfoBar and the sidebar
 * highlight are about). Follows the pane's target, not the last attached
 * client: an unlinked session is "shown" only while it is a pane's target.
 */
export function useActivePaneSession(): PaneSession | null {
  const pane = useWorkspaceStore((s) => activePane(s)?.pane ?? null);
  const session = usePaneSession(pane?.paneId ?? '', pane?.target ?? EMPTY_TARGET);
  return pane ? session : null;
}

/** `{ record, unlinked, tmuxName }` of the active pane (all null without one). */
export function useShownSession(): ShownSession {
  const session = useActivePaneSession();
  if (!session) return NONE;
  return { record: session.record, unlinked: session.unlinked, tmuxName: session.tmuxName };
}
