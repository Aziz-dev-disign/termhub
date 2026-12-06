import type { TmuxSessionInfo } from '@termhub/shared';
import { TMUX_SESSION_PREFIX } from '@termhub/shared/constants';

import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { cn } from '@renderer/lib/utils';

/** Short, readable id: the managed prefix is implied in the list. */
export function shortSessionId(name: string): string {
  const id = name.startsWith(TMUX_SESSION_PREFIX) ? name.slice(TMUX_SESSION_PREFIX.length) : name;
  return id.length > 8 ? id.slice(0, 8) : id;
}

function formatCreatedAt(epochMs: number): string {
  const date = new Date(epochMs);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface SessionItemProps {
  session: TmuxSessionInfo;
  /** This window's visual client is attached to the session. */
  active: boolean;
  disabled?: boolean;
  onSelect: (name: string) => void;
}

/** One managed tmux session in the sidebar. */
export function SessionItem({ session, active, disabled, onSelect }: SessionItemProps) {
  const attached = session.attachedClients > 0;
  return (
    <button
      type="button"
      data-testid="session-item"
      data-session-name={session.name}
      data-active={active ? 'true' : 'false'}
      aria-current={active ? 'true' : undefined}
      title={session.name}
      disabled={disabled}
      onClick={() => onSelect(session.name)}
      className={cn(
        'app-no-drag group relative flex h-8 w-full items-center gap-2.5 rounded-md pr-2 pl-2.5 text-left outline-none transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default',
        active ? 'bg-primary/12' : 'hover:bg-surface-3',
      )}
    >
      {active ? (
        <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-primary" />
      ) : null}
      <StatusIndicator
        state={attached ? 'running' : 'detached'}
        label={attached ? 'Client attached' : 'No client attached'}
      />
      <span
        className={cn(
          'min-w-0 flex-1 truncate font-mono text-sm',
          active ? 'text-foreground' : 'text-foreground/85',
        )}
      >
        {shortSessionId(session.name)}
      </span>
      <span className="shrink-0 font-mono text-2xs text-subtle-foreground tabular-nums group-hover:text-muted-foreground">
        {session.windows > 1 ? `${session.windows}w · ` : ''}
        {formatCreatedAt(session.createdAt)}
      </span>
    </button>
  );
}
