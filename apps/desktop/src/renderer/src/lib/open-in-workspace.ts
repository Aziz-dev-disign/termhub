import type { PaneTarget } from '@termhub/shared/constants';

import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

type OpenableTarget = Exclude<PaneTarget, { kind: 'empty' }>;

/**
 * Shows a session (or an unlinked tmux session) in the Workspace, from the
 * sidebar or the search palette. Already shown: its tab + pane are focused,
 * never duplicated (workspace-store rule). Otherwise it opens where Settings >
 * Workspace & Sessions > Open sessions in says (a new tab by default), and
 * `optionHeld` (⌥-click / ⌥↵) does the other one. A new tab falls back to the
 * active pane when that pane is empty or the tab limit is reached. Never
 * starts or restarts anything.
 */
export async function openInWorkspace(target: OpenableTarget, optionHeld = false): Promise<void> {
  useUiStore.getState().navigate('workspace');
  const workspace = useWorkspaceStore.getState();
  await workspace.openSession(target, { placement: workspace.defaultPlacement(optionHeld) });
}
