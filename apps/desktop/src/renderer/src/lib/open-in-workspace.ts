import type { PaneTarget } from '@termhub/shared/constants';

import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

type OpenableTarget = Exclude<PaneTarget, { kind: 'empty' }>;

/**
 * Shows a session (or an unlinked tmux session) in the Workspace, from the
 * sidebar or the search palette. Default: the active pane (through the
 * sessions store, which keeps `activeSessionId` in sync). `newTab` (Option
 * held): a new tab. A target already on screen is focused, never duplicated
 * (workspace-store rule). Never starts or restarts anything.
 */
export async function openInWorkspace(target: OpenableTarget, newTab = false): Promise<void> {
  if (!newTab) {
    const sessions = useSessionsStore.getState();
    if (target.kind === 'session') await sessions.select(target.sessionId);
    else await sessions.selectUnlinked(target.tmuxName);
    return;
  }
  useUiStore.getState().navigate('workspace');
  await useWorkspaceStore.getState().openSession(target, { placement: 'new-tab' });
}
