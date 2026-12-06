import { layoutPanes } from '@termhub/shared/constants';
import { Plus, X } from 'lucide-react';

import { AgentIcon } from '@renderer/components/agents/AgentIcon';
import { IconButton } from '@renderer/components/ui/icon-button';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { usePaneSession } from '@renderer/hooks/use-shown-session';
import { PANE_STATE_META } from '@renderer/lib/pane-state-meta';
import type { LayoutTab } from '@renderer/lib/workspace-layout';
import { cn } from '@renderer/lib/utils';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

function TabItem({ tab, index, active }: { tab: LayoutTab; index: number; active: boolean }) {
  const panes = layoutPanes(tab.root);
  const activePane = panes.find((p) => p.paneId === tab.activePaneId) ?? panes[0];
  const session = usePaneSession(activePane?.paneId ?? '', activePane?.target ?? { kind: 'empty' });
  const meta = PANE_STATE_META[session.state];
  const name = session.record?.name ?? session.tmuxName ?? 'New tab';
  const extra = panes.length > 1 ? `+${panes.length - 1}` : null;
  const shortcut = index < 9 ? ` (⌘${index + 1})` : '';

  return (
    <div
      role="tab"
      aria-selected={active}
      data-testid="tab"
      data-tab-id={tab.id}
      data-active={active ? 'true' : 'false'}
      data-pane-count={panes.length}
      title={`${name}${extra ? ` and ${panes.length - 1} more` : ''}${shortcut}`}
      onMouseDown={(event) => {
        // Middle click closes the tab (detach only), like browsers.
        if (event.button === 1) {
          event.preventDefault();
          void useWorkspaceStore.getState().closeTab(tab.id);
        }
      }}
      className={cn(
        'app-no-drag group relative flex h-7 max-w-[13rem] min-w-[6.5rem] shrink-0 items-center gap-1.5 rounded-md pr-0.5 pl-2.5 text-xs transition-colors select-none',
        active
          ? 'bg-surface-3 text-foreground shadow-[inset_0_-2px_0_var(--primary)]'
          : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground/90',
      )}
    >
      <button
        type="button"
        data-testid="tab-select-btn"
        onClick={() => void useWorkspaceStore.getState().activateTab(tab.id)}
        className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <StatusIndicator state={meta.indicator} label={meta.label} />
        {session.record ? (
          <AgentIcon
            agentType={session.record.agentType}
            className={cn('size-3 shrink-0', session.record.agentType !== 'shell' && 'text-primary/85')}
          />
        ) : null}
        <span className={cn('min-w-0 truncate', !session.record && session.tmuxName && 'font-mono text-2xs')}>
          {name}
        </span>
        {extra ? (
          <span data-testid="tab-pane-extra" className="shrink-0 text-2xs text-subtle-foreground">
            {extra}
          </span>
        ) : null}
      </button>
      <IconButton
        size="sm"
        label="Close tab — its sessions keep running"
        data-testid="tab-close-btn"
        className={cn('ml-auto', active ? 'opacity-80' : 'opacity-0 group-hover:opacity-80 focus-visible:opacity-100')}
        onClick={() => void useWorkspaceStore.getState().closeTab(tab.id)}
      >
        <X />
      </IconButton>
    </div>
  );
}

/** One tab per workspace tab; "+" opens a new tab with an empty pane (session picker). */
export function TabBar() {
  const tabs = useWorkspaceStore((s) => s.tabs);
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);

  return (
    <div
      data-testid="tab-bar"
      role="tablist"
      aria-label="Workspace tabs"
      className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border-subtle bg-background px-2 [scrollbar-width:none]"
    >
      {tabs.map((tab, index) => (
        <TabItem key={tab.id} tab={tab} index={index} active={tab.id === activeTabId} />
      ))}
      <IconButton
        label="New tab (⌘T)"
        data-testid="new-tab-btn"
        className="shrink-0"
        onClick={() => void useWorkspaceStore.getState().newTab()}
      >
        <Plus />
      </IconButton>
    </div>
  );
}
