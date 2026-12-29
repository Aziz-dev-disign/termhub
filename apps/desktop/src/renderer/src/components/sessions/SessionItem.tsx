import { hint } from '@renderer/lib/key-hint';
import { useState } from 'react';
import type { TermHubSession } from '@termhub/shared';
import { MoreHorizontal } from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { AGENT_LABEL, SESSION_STATUS_META } from '@renderer/lib/session-status';
import { cn } from '@renderer/lib/utils';
import { optionClickHint } from '@renderer/lib/workspace-preferences';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';

import { SessionMenu } from './SessionMenu';
import { SessionStatusBadge } from './SessionStatusBadge';
import { useMessages } from '@renderer/stores/language-store';

interface SessionItemProps {
  session: TermHubSession;
  /** The session is the one shown in the Workspace. */
  active: boolean;
  /** 1-based position for the ⌘1…⌘9 shortcut hint, if any. */
  shortcutIndex: number | null;
  /** `optionHeld`: ⌥-click (opens the other way than Settings > Workspace & Sessions > Open sessions in). */
  onSelect: (sessionId: string, options: { optionHeld: boolean }) => void;
  /** Row test id (`session-item` in the session list, `project-session-item` under an expanded project). */
  testId?: string;
  /** Compact, indented row under an expanded sidebar project. */
  nested?: boolean;
}

/** One TermHub session in the sidebar: select on click, actions in the "⋯" / context menu. */
export function SessionItem({
  session,
  active,
  shortcutIndex,
  onSelect,
  testId = 'session-item',
  nested = false,
}: SessionItemProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const meta = SESSION_STATUS_META[session.status];
  const shortcut = shortcutIndex !== null ? ` (${hint(`⌘${shortcutIndex}`)})` : '';
  const openSessionIn = useWorkspacePreferencesStore((s) => s.preferences.openSessionIn);
  const m = useMessages();

  return (
    <div
      data-testid={testId}
      data-session-id={session.id}
      data-project-id={session.projectId}
      data-tmux-name={session.tmuxSessionName}
      data-status={session.status}
      data-active={active ? 'true' : 'false'}
      aria-current={active ? 'true' : undefined}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
      className={cn(
        'group relative flex items-center rounded-md transition-colors',
        nested ? 'h-7' : 'h-8',
        active ? 'bg-primary/12' : 'hover:bg-surface-3',
        menuOpen && !active && 'bg-surface-3',
      )}
    >
      {active ? (
        <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-primary" />
      ) : null}
      <button
        type="button"
        title={`${session.name} — ${AGENT_LABEL[session.agentType]} · ${m.sessions.status[session.status].label}${shortcut}\n${session.workingDirectory}\n${optionClickHint(openSessionIn, m.workspace)}`}
        onClick={(event) => onSelect(session.id, { optionHeld: event.altKey })}
        className={cn(
          'app-no-drag flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
          nested ? 'pl-8' : 'pl-2.5',
        )}
      >
        <StatusIndicator state={meta.indicator} />
        <SessionAgent agentType={session.agentType} className="-mr-1" />
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            nested ? 'text-sm' : 'text-base',
            active ? 'text-foreground' : 'text-foreground/85',
            !(session.status === 'running' || session.status === 'detached') && 'text-muted-foreground',
          )}
        >
          {session.name}
        </span>
        <SessionStatusBadge
          status={session.status}
          compact
          className={cn('transition-[margin] group-hover:mr-6', menuOpen && 'mr-6')}
        />
      </button>
      <SessionMenu session={session} open={menuOpen} onOpenChange={setMenuOpen}>
        <button
          type="button"
          aria-label={m.sessions.item.actionsFor(session.name)}
          title={m.sessions.item.actions}
          data-testid="session-menu-trigger"
          className={cn(
            'app-no-drag absolute right-1 inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none transition-opacity',
            'hover:bg-surface-4 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5',
            menuOpen ? 'bg-surface-4 text-foreground opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
        >
          <MoreHorizontal />
        </button>
      </SessionMenu>
    </div>
  );
}
