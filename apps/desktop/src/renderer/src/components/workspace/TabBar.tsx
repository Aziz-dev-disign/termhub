import { hint } from '@renderer/lib/key-hint';
import { layoutPanes } from '@termhub/shared/constants';
import { Columns2, Plus, Rows2, X } from 'lucide-react';

import { AgentIcon } from '@renderer/components/agents/AgentIcon';
import { IconButton } from '@renderer/components/ui/icon-button';
import { runAppAction } from '@renderer/hooks/use-global-shortcuts';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { usePaneSession } from '@renderer/hooks/use-shown-session';
import { PANE_STATE_META } from '@renderer/lib/pane-state-meta';
import { splitBlockedReason, type LayoutTab } from '@renderer/lib/workspace-layout';
import { cn } from '@renderer/lib/utils';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';
import { useMessages } from '@renderer/stores/language-store';

function TabItem({ tab, index, active }: { tab: LayoutTab; index: number; active: boolean }) {
  const panes = layoutPanes(tab.root);
  const activePane = panes.find((p) => p.paneId === tab.activePaneId) ?? panes[0];
  const session = usePaneSession(activePane?.paneId ?? '', activePane?.target ?? { kind: 'empty' });
  const meta = PANE_STATE_META[session.state];
  const m = useMessages();
  const t = m.workspace.tabs;
  const stateLabel = m.workspace.paneState[session.state];
  const name = session.record?.name ?? session.tmuxName ?? t.newTab;
  const extra = panes.length > 1 ? `+${panes.length - 1}` : null;
  const shortcut = index < 9 ? ` (${hint(`⌘${index + 1}`)})` : '';

  return (
    <div
      role="tab"
      aria-selected={active}
      data-testid="tab"
      data-tab-id={tab.id}
      data-active={active ? 'true' : 'false'}
      data-pane-count={panes.length}
      title={`${name}${extra ? t.andMore(panes.length - 1) : ''}${shortcut}`}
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
        <StatusIndicator state={meta.indicator} label={stateLabel} />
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
        label={t.closeTab}
        data-testid="tab-close-btn"
        className={cn('ml-auto', active ? 'opacity-80' : 'opacity-0 group-hover:opacity-80 focus-visible:opacity-100')}
        onClick={() => void useWorkspaceStore.getState().closeTab(tab.id)}
      >
        <X />
      </IconButton>
    </div>
  );
}

const SPLITS = [
  { direction: 'row', labelKey: 'splitRight', shortcut: '⌘D', testId: 'split-right-btn', Icon: Columns2 },
  { direction: 'column', labelKey: 'splitDown', shortcut: '⇧⌘D', testId: 'split-down-btn', Icon: Rows2 },
] as const;

/**
 * Split right / Split down: the same code path as ⌘D / ⌘⇧D (the active pane is
 * split, the new pane shows the session picker). Disabled with the reason in
 * its tooltip when the active tab is full. A disabled button gets no pointer
 * events: the tooltip sits on its wrapper.
 */
function SplitButtons() {
  const m = useMessages();
  const blocked = useWorkspaceStore((s) =>
    splitBlockedReason(
      s.tabs.find((t) => t.id === s.activeTabId),
      m.workspace,
    ),
  );
  return (
    <div
      data-testid="split-controls"
      className="sticky right-0 ml-auto flex shrink-0 items-center gap-0.5 border-l border-border-subtle bg-background pl-1.5"
    >
      {SPLITS.map(({ direction, labelKey, shortcut, testId, Icon }) => {
        const label = m.workspace.tabs[labelKey];
        const title = blocked === null ? `${label} (${hint(shortcut)})` : `${label} (${hint(shortcut)}) — ${blocked}`;
        return (
          <span key={direction} title={title} className="inline-flex">
            <IconButton
              label={`${label} (${hint(shortcut)})`}
              title={title}
              data-testid={testId}
              disabled={blocked !== null}
              onClick={() => runAppAction({ type: 'split', direction })}
            >
              <Icon />
            </IconButton>
          </span>
        );
      })}
    </div>
  );
}

/** One tab per workspace tab; "+" opens a new tab with an empty pane (session picker); split controls on the right. */
export function TabBar() {
  const tabs = useWorkspaceStore((s) => s.tabs);
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);
  const m = useMessages();

  return (
    <div
      data-testid="tab-bar"
      role="tablist"
      aria-label={m.workspace.tabs.tabList}
      className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border-subtle bg-background px-2 [scrollbar-width:none]"
    >
      {tabs.map((tab, index) => (
        <TabItem key={tab.id} tab={tab} index={index} active={tab.id === activeTabId} />
      ))}
      <IconButton
        label={m.workspace.tabs.newTabButton}
        data-testid="new-tab-btn"
        className="shrink-0"
        onClick={() => void useWorkspaceStore.getState().newTab()}
      >
        <Plus />
      </IconButton>
      <SplitButtons />
    </div>
  );
}
