import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { useActivePaneSession } from '@renderer/hooks/use-shown-session';
import { liveTabIds } from '@renderer/lib/workspace-layout';
import { cn } from '@renderer/lib/utils';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

import { InspectorPanel } from './InspectorPanel';
import { ShellHistoryPanel } from './ShellHistoryPanel';
import { PaneTree } from './PaneTree';
import { SessionInfoBar } from './SessionInfoBar';
import { TabBar } from './TabBar';
import { WorkspaceEmptyState } from './TerminalEmptyState';
import { useMessages } from '@renderer/stores/language-store';

interface WorkspaceViewProps {
  /** Whether the view is shown. It stays mounted while hidden so the panes' xterms keep their screen. */
  visible: boolean;
}

/**
 * Workspace: info bar of the active pane, tab bar, and the panes of every
 * LIVE tab (the `liveTabs` most recently shown, Settings > Workspace &
 * Sessions; a change applies at once). Live tabs are stacked in the same box: only the active one is visible, the others stay
 * mounted with their xterm and tmux client (same size, `visibility: hidden`,
 * inert), so switching tabs is instant and keeps scrollback and scroll
 * position. Older tabs are not rendered; they re-attach when shown again.
 */
export function WorkspaceView({ visible }: WorkspaceViewProps) {
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);
  const liveLimit = useWorkspacePreferencesStore((s) => s.preferences.liveTabs);
  // Tab order (not recency): a live tab's DOM node never moves.
  const liveTabs = useWorkspaceStore(
    useShallow((s) => {
      const live = liveTabIds(s.recentTabIds, s, liveLimit);
      return s.tabs.filter((t) => live.has(t.id));
    }),
  );
  const hasTabs = useWorkspaceStore((s) => s.tabs.length > 0);
  const requestFocus = useWorkspaceStore((s) => s.requestFocus);
  const pane = useActivePaneSession();
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const historyOpen = useUiStore((s) => s.historyOpen);
  const m = useMessages();

  // Give keyboard focus back to the active terminal when returning to the Workspace.
  useEffect(() => {
    if (visible) requestFocus();
  }, [visible, requestFocus]);

  return (
    <section
      data-testid="view-workspace"
      hidden={!visible}
      aria-label={m.layout.sidebar.workspace}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <SessionInfoBar pane={pane} />
      {hasTabs ? <TabBar /> : null}
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          {liveTabs.map((tab) => {
            const shown = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                data-testid="tab-panel"
                data-tab-id={tab.id}
                data-shown={shown ? 'true' : 'false'}
                aria-hidden={shown ? undefined : true}
                inert={!shown}
                className={cn('absolute inset-0 flex flex-col', !shown && 'invisible')}
              >
                <PaneTree tabId={tab.id} root={tab.root} activePaneId={tab.activePaneId} visible={visible && shown} />
              </div>
            );
          })}
          {liveTabs.length === 0 ? <WorkspaceEmptyState /> : null}
        </div>
        {/* Side panel next to the terminals (fixed width): mounted only while shown, so its timers stop when hidden. */}
        {visible && inspectorOpen ? <InspectorPanel pane={pane} /> : null}
        {visible && historyOpen ? <ShellHistoryPanel pane={pane} /> : null}
      </div>
    </section>
  );
}
