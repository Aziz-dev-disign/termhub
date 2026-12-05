import { Plus, RefreshCw, TerminalSquare } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { cn } from '@renderer/lib/utils';
import { useTerminalStore } from '@renderer/stores/terminal-store';

function formatCreatedAt(epochMs: number): string {
  const date = new Date(epochMs);
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** Narrow left panel: managed tmux sessions on the TermHub socket. */
export function SessionPanel() {
  const sessions = useTerminalStore((s) => s.sessions);
  const sessionsLoading = useTerminalStore((s) => s.sessionsLoading);
  const currentClient = useTerminalStore((s) => s.currentClient);
  const busy = useTerminalStore((s) => s.busy);
  const tmuxAvailable = useTerminalStore((s) => s.systemInfo?.tmux.available === true);
  const refreshSessions = useTerminalStore((s) => s.refreshSessions);
  const createSessionAndAttach = useTerminalStore((s) => s.createSessionAndAttach);
  const attach = useTerminalStore((s) => s.attach);

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
      <div className="flex h-9 shrink-0 items-center justify-between pl-3 pr-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Sessions
          <span className="ml-1.5 font-normal">{sessions.length}</span>
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Refresh sessions"
          title="Refresh sessions"
          data-testid="refresh-sessions-btn"
          disabled={sessionsLoading}
          onClick={() => void refreshSessions()}
        >
          <RefreshCw className={cn(sessionsLoading && 'animate-spin')} />
        </Button>
      </div>

      <div className="px-2 pb-2">
        <Button
          className="w-full"
          size="sm"
          data-testid="new-session-btn"
          disabled={busy || !tmuxAvailable}
          onClick={() => void createSessionAndAttach()}
        >
          <Plus />
          New session
        </Button>
      </div>

      <ul className="flex-1 space-y-px overflow-y-auto px-2 pb-2">
        {sessions.length === 0 ? (
          <li className="px-2 py-6 text-center text-xs text-muted-foreground">
            {sessionsLoading ? 'Loading…' : 'No managed sessions yet.'}
          </li>
        ) : (
          sessions.map((session) => {
            const isCurrent = currentClient?.sessionName === session.name;
            return (
              <li key={session.name}>
                <button
                  type="button"
                  data-testid="session-item"
                  data-session-name={session.name}
                  data-active={isCurrent ? 'true' : 'false'}
                  disabled={busy}
                  onClick={() => void attach(session.name)}
                  className={cn(
                    'group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors outline-none',
                    'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default',
                    isCurrent ? 'bg-primary/12 text-foreground' : 'hover:bg-accent',
                  )}
                >
                  <TerminalSquare
                    className={cn(
                      'size-3.5 shrink-0',
                      isCurrent ? 'text-primary' : 'text-muted-foreground',
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-xs">{session.name}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      {formatCreatedAt(session.createdAt)} · {session.windows} win ·{' '}
                      {session.attachedClients} client{session.attachedClients === 1 ? '' : 's'}
                    </span>
                  </span>
                  {session.attachedClients > 0 ? (
                    <span
                      aria-label="Attached"
                      className="size-1.5 shrink-0 rounded-full bg-success"
                    />
                  ) : null}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </aside>
  );
}
