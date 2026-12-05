import type { ReactNode } from 'react';
import { Loader2, PlugZap, Power, RotateCcw, Unplug } from 'lucide-react';

import { TerminalView } from '@renderer/components/terminal/TerminalView';
import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { useTerminalStore, type TerminalStatus } from '@renderer/stores/terminal-store';

const STATUS_BADGE: Record<
  TerminalStatus,
  { label: string; variant: 'success' | 'default' | 'secondary' | 'warning' | 'destructive' }
> = {
  idle: { label: 'Idle', variant: 'secondary' },
  attaching: { label: 'Attaching', variant: 'default' },
  attached: { label: 'Attached', variant: 'success' },
  detached: { label: 'Detached', variant: 'secondary' },
  exited: { label: 'Exited', variant: 'warning' },
  error: { label: 'Error', variant: 'destructive' },
};

export function TerminalArea() {
  const status = useTerminalStore((s) => s.status);
  const currentClient = useTerminalStore((s) => s.currentClient);
  const lastSessionName = useTerminalStore((s) => s.lastSessionName);
  const lastExit = useTerminalStore((s) => s.lastExit);
  const busy = useTerminalStore((s) => s.busy);
  const detach = useTerminalStore((s) => s.detach);
  const reattach = useTerminalStore((s) => s.reattach);

  const badge = STATUS_BADGE[status];
  const sessionLabel = currentClient?.sessionName ?? lastSessionName;
  const canReattach = !currentClient && lastSessionName !== null && status !== 'attaching';

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-surface px-3">
        <Badge variant={badge.variant} data-testid="terminal-status" data-status={status}>
          {badge.label}
        </Badge>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {sessionLabel ?? 'No session'}
        </span>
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
          >
            <RotateCcw />
            Re-attach
          </Button>
        ) : null}
      </div>

      <div className="relative min-h-0 flex-1 bg-background">
        {currentClient ? (
          <div className="absolute inset-0 py-1.5 pl-2.5 pr-1">
            <TerminalView key={currentClient.clientId} clientId={currentClient.clientId} />
          </div>
        ) : (
          <EmptyState status={status} sessionName={lastSessionName} exit={lastExit} />
        )}
      </div>
    </section>
  );
}

interface EmptyStateProps {
  status: TerminalStatus;
  sessionName: string | null;
  exit: { exitCode: number; signal: number | null } | null;
}

function EmptyState({ status, sessionName, exit }: EmptyStateProps) {
  if (status === 'attaching') {
    return (
      <Centered>
        <Loader2 className="size-5 animate-spin text-primary" />
        <p className="text-xs text-muted-foreground">Attaching to {sessionName ?? 'session'}…</p>
      </Centered>
    );
  }

  if (status === 'exited' && exit) {
    return (
      <Centered>
        <div
          data-testid="terminal-exited"
          className="flex max-w-sm flex-col items-center gap-2 rounded-lg border border-warning/30 bg-warning/5 px-5 py-4 text-center"
        >
          <Power className="size-5 text-warning" />
          <p className="text-sm font-medium">Terminal client exited</p>
          <p className="text-xs text-muted-foreground">
            <span className="font-mono">{sessionName}</span> · exit code{' '}
            <span className="font-mono">{exit.exitCode}</span>
            {exit.signal !== null ? (
              <>
                {' '}
                · signal <span className="font-mono">{exit.signal}</span>
              </>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">
            If the tmux session ended, it is gone from the list. Otherwise you can re-attach.
          </p>
        </div>
      </Centered>
    );
  }

  if (status === 'detached') {
    return (
      <Centered>
        <PlugZap className="size-5 text-muted-foreground" />
        <p className="text-sm font-medium">Detached</p>
        <p className="max-w-xs text-center text-xs text-muted-foreground">
          <span className="font-mono">{sessionName}</span> is still running in tmux. Re-attach or pick
          another session.
        </p>
      </Centered>
    );
  }

  return (
    <Centered>
      <p className="text-sm font-medium">No terminal attached</p>
      <p className="text-xs text-muted-foreground">
        Create a new session or select one on the left.
      </p>
    </Centered>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-2 p-6">{children}</div>;
}
