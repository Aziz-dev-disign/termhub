import { RotateCcw, Unplug } from 'lucide-react';

import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { Separator } from '@renderer/components/ui/separator';
import { StatusIndicator, type IndicatorState } from '@renderer/components/ui/status-indicator';
import { useTerminalStore, type TerminalStatus } from '@renderer/stores/terminal-store';

const STATUS: Record<
  TerminalStatus,
  {
    label: string;
    variant: 'success' | 'default' | 'secondary' | 'warning' | 'destructive';
    indicator: IndicatorState;
  }
> = {
  idle: { label: 'No client', variant: 'secondary', indicator: 'neutral' },
  attaching: { label: 'Attaching', variant: 'default', indicator: 'pending' },
  attached: { label: 'Attached', variant: 'success', indicator: 'running' },
  detached: { label: 'Detached', variant: 'secondary', indicator: 'detached' },
  exited: { label: 'Client exited', variant: 'warning', indicator: 'process_exited' },
  error: { label: 'Error', variant: 'destructive', indicator: 'error' },
};

/** Header of the Workspace: current session, client status, detach / re-attach. */
export function SessionInfoBar() {
  const status = useTerminalStore((s) => s.status);
  const currentClient = useTerminalStore((s) => s.currentClient);
  const lastSessionName = useTerminalStore((s) => s.lastSessionName);
  const busy = useTerminalStore((s) => s.busy);
  const detach = useTerminalStore((s) => s.detach);
  const reattach = useTerminalStore((s) => s.reattach);
  const sessionName = currentClient?.sessionName ?? lastSessionName;
  const session = useTerminalStore((s) =>
    sessionName ? s.sessions.find((x) => x.name === sessionName) : undefined,
  );

  const meta = STATUS[status];
  const canReattach = !currentClient && lastSessionName !== null && status !== 'attaching';

  return (
    <header className="app-drag flex h-titlebar shrink-0 items-center gap-3 border-b border-border-subtle bg-background pr-2.5 pl-4">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <Badge variant={meta.variant} data-testid="terminal-status" data-status={status}>
          <StatusIndicator state={meta.indicator} />
          {meta.label}
        </Badge>
        {sessionName ? (
          <>
            <span className="app-no-drag min-w-0 truncate font-mono text-sm text-foreground/90 select-text">
              {sessionName}
            </span>
            {session ? (
              <>
                <Separator orientation="vertical" className="h-3.5" />
                <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
                  {session.windows} {session.windows === 1 ? 'window' : 'windows'} ·{' '}
                  {session.attachedClients} {session.attachedClients === 1 ? 'client' : 'clients'}
                </span>
              </>
            ) : null}
          </>
        ) : (
          <span className="text-sm text-muted-foreground">No session selected</span>
        )}
      </div>

      {currentClient ? (
        <Button
          variant="outline"
          size="sm"
          data-testid="detach-btn"
          disabled={busy}
          onClick={() => void detach()}
          title="Detach this view. The tmux session keeps running."
        >
          <Unplug />
          Detach
        </Button>
      ) : null}
      {canReattach ? (
        <Button
          variant="outline"
          size="sm"
          data-testid="reattach-btn"
          disabled={busy}
          onClick={() => void reattach()}
          title={`Attach a new view to ${lastSessionName}`}
        >
          <RotateCcw />
          Re-attach
        </Button>
      ) : null}
    </header>
  );
}
