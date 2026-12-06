import { Plus, RefreshCw } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { ScrollArea } from '@renderer/components/ui/scroll-area';
import { cn } from '@renderer/lib/utils';
import { useSystemStore } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiStore } from '@renderer/stores/ui-store';

import { SessionItem } from './SessionItem';

/** Sidebar section: managed tmux sessions on the TermHub socket. */
export function SessionList() {
  const sessions = useTerminalStore((s) => s.sessions);
  const sessionsLoading = useTerminalStore((s) => s.sessionsLoading);
  const sessionsLoaded = useTerminalStore((s) => s.sessionsLoaded);
  // The session being switched to is highlighted right away (latest click wins).
  const activeName = useTerminalStore(
    (s) => s.targetSessionName ?? s.currentClient?.sessionName ?? null,
  );
  const busy = useTerminalStore((s) => s.busy);
  const refreshSessions = useTerminalStore((s) => s.refreshSessions);
  const createSessionAndAttach = useTerminalStore((s) => s.createSessionAndAttach);
  const attach = useTerminalStore((s) => s.attach);
  const tmuxAvailable = useSystemStore((s) => s.info?.tmux.available === true);
  const navigate = useUiStore((s) => s.navigate);

  const onSelect = (name: string): void => {
    navigate('workspace');
    void attach(name);
  };
  const onCreate = (): void => {
    navigate('workspace');
    void createSessionAndAttach();
  };

  return (
    <section aria-labelledby="sidebar-sessions-heading" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-7 shrink-0 items-center gap-1 pr-2 pl-4">
        <h2
          id="sidebar-sessions-heading"
          className="flex-1 text-2xs font-semibold tracking-[0.06em] text-subtle-foreground uppercase"
        >
          tmux sessions
          {sessionsLoaded ? (
            <span className="ml-1.5 font-mono font-normal tracking-normal tabular-nums">
              {sessions.length}
            </span>
          ) : null}
        </h2>
        <IconButton
          size="sm"
          label="Refresh sessions"
          data-testid="refresh-sessions-btn"
          disabled={sessionsLoading}
          onClick={() => void refreshSessions()}
        >
          <RefreshCw className={cn(sessionsLoading && 'animate-spin')} />
        </IconButton>
        <IconButton
          size="sm"
          label="New session"
          data-testid="new-session-btn"
          disabled={busy || !tmuxAvailable}
          onClick={onCreate}
        >
          <Plus />
        </IconButton>
      </div>

      <ScrollArea className="flex-1 px-2 pb-2">
        {sessions.length === 0 ? (
          <p className="px-2.5 py-2 text-sm text-subtle-foreground">
            {sessionsLoaded ? 'No managed sessions.' : sessionsLoading ? 'Loading…' : null}
          </p>
        ) : (
          <ul className="space-y-px">
            {sessions.map((session) => (
              <li key={session.name}>
                <SessionItem
                  session={session}
                  active={activeName === session.name}
                  onSelect={onSelect}
                />
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </section>
  );
}
