import type { PaneTarget } from '@termhub/shared/constants';

import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

type OpenableTarget = Exclude<PaneTarget, { kind: 'empty' }>;

/**
 * Shows a session (or an unlinked tmux session) in the Workspace, from the
 * sidebar or the search palette. Already shown: its tab + pane are focused,
 * never duplicated (workspace-store rule). Otherwise it opens in a NEW tab
 * (the active tab keeps what it shows), or in the active pane when that pane
 * is empty or the tab limit is reached. `replaceActive` (Option held): shows
 * it in the active pane instead. Never starts or restarts anything.
 */
export async function openInWorkspace(target: OpenableTarget, replaceActive = false): Promise<void> {
  if (replaceActive) {
    const sessions = useSessionsStore.getState();
    if (target.kind === 'session') await sessions.select(target.sessionId);
    else await sessions.selectUnlinked(target.tmuxName);
    return;
  }
  useUiStore.getState().navigate('workspace');
  const workspace = useWorkspaceStore.getState();
  await workspace.openSession(target, { placement: workspace.defaultPlacement() });
}
