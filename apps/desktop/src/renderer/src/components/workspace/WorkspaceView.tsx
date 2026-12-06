import { useEffect } from 'react';

import { useActivePaneSession } from '@renderer/hooks/use-shown-session';
import { activeTab } from '@renderer/lib/workspace-layout';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

import { PaneTree } from './PaneTree';
import { SessionInfoBar } from './SessionInfoBar';
import { TabBar } from './TabBar';
import { WorkspaceEmptyState } from './TerminalEmptyState';

interface WorkspaceViewProps {
  /** Whether the view is shown. It stays mounted while hidden so the panes' xterms keep their screen. */
  visible: boolean;
}

/**
 * Workspace: info bar of the active pane, tab bar, and the visible tab's
 * panes. Only the visible tab is rendered: hidden tabs have no xterm and no
 * tmux client (they are re-attached, losslessly, when shown again).
 */
export function WorkspaceView({ visible }: WorkspaceViewProps) {
  const tab = useWorkspaceStore((s) => activeTab(s));
  const hasTabs = useWorkspaceStore((s) => s.tabs.length > 0);
  const requestFocus = useWorkspaceStore((s) => s.requestFocus);
  const pane = useActivePaneSession();

  // Give keyboard focus back to the active terminal when returning to the Workspace.
  useEffect(() => {
    if (visible) requestFocus();
  }, [visible, requestFocus]);

  return (
    <section
      data-testid="view-workspace"
      hidden={!visible}
      aria-label="Workspace"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <SessionInfoBar pane={pane} />
      {hasTabs ? <TabBar /> : null}
      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        {tab ? (
          <PaneTree key={tab.id} tabId={tab.id} root={tab.root} activePaneId={tab.activePaneId} visible={visible} />
        ) : (
          <WorkspaceEmptyState />
        )}
      </div>
    </section>
  );
}
