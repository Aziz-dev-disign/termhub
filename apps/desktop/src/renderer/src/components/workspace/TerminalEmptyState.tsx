import { AlertTriangle, CircleSlash, Loader2, Plus, RotateCcw, SquareTerminal, Unplug } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { useEngineStatus } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

/** What the Workspace shows when no visual client is attached. */
export function TerminalEmptyState() {
  const status = useTerminalStore((s) => s.status);
  const sessionName = useTerminalStore((s) => s.lastSessionName);
  const exit = useTerminalStore((s) => s.lastExit);
  const busy = useTerminalStore((s) => s.busy);
  const hasSessions = useTerminalStore((s) => s.sessions.length > 0);
  const createSessionAndAttach = useTerminalStore((s) => s.createSessionAndAttach);
  const reattach = useTerminalStore((s) => s.reattach);
  const targetSessionName = useTerminalStore((s) => s.targetSessionName);
  const engine = useEngineStatus();

  const newSession = (
    <Button
      data-testid="empty-new-session-btn"
      disabled={busy || engine.state !== 'ok'}
      onClick={() => void createSessionAndAttach()}
    >
      <Plus />
      New session
    </Button>
  );

  if (status === 'attaching') {
    return (
      <EmptyState
        icon={<Loader2 className="animate-spin text-primary" />}
        title="Attaching…"
        description={<span className="font-mono">{targetSessionName ?? sessionName ?? 'session'}</span>}
      />
    );
  }

  if (engine.state === 'error') {
    return (
      <EmptyState
        tone="destructive"
        icon={<AlertTriangle />}
        title={engine.label}
        description={<span className="select-text">{engine.detail}</span>}
      />
    );
  }

  const exitDetail = exit ? (
    <>
      {' '}
      · exit code <span className="font-mono text-foreground/85">{exit.exitCode}</span>
      {exit.signal !== null ? (
        <>
          {' '}
          · signal <span className="font-mono text-foreground/85">{exit.signal}</span>
        </>
      ) : null}
    </>
  ) : null;

  if (status === 'exited') {
    return (
      <EmptyState
        data-testid="terminal-exited"
        data-session-alive="true"
        tone="warning"
        icon={<Unplug />}
        title="Disconnected — the session is still running"
        description={
          <>
            <p>
              <span className="font-mono text-foreground/85">{sessionName}</span>
              {exitDetail}
            </p>
            <p className="mt-1">The view lost its connection; the tmux session and its processes kept running.</p>
          </>
        }
        actions={
          <>
            <Button data-testid="terminal-exited-reattach-btn" disabled={busy} onClick={() => void reattach()}>
              <RotateCcw />
              Re-attach
            </Button>
            <Button variant="outline" disabled={busy || engine.state !== 'ok'} onClick={() => void createSessionAndAttach()}>
              <Plus />
              New session
            </Button>
          </>
        }
      />
    );
  }

  if (status === 'ended') {
    return (
      <EmptyState
        data-testid="terminal-ended"
        data-session-alive="false"
        icon={<CircleSlash />}
        title="Session ended"
        description={
          <>
            <p>
              <span className="font-mono text-foreground/85">{sessionName}</span>
              {exitDetail}
            </p>
            <p className="mt-1">
              The tmux session no longer exists, so it cannot be re-attached. Its processes are gone.
            </p>
          </>
        }
        actions={newSession}
      />
    );
  }

  if (status === 'detached') {
    return (
      <EmptyState
        icon={<Unplug />}
        title="Detached"
        description={
          <>
            <span className="font-mono text-foreground/85">{sessionName}</span> is still running in
            tmux. Re-attach, pick another session, or start a new one.
          </>
        }
        actions={newSession}
      />
    );
  }

  return (
    <EmptyState
      icon={<SquareTerminal />}
      title="No terminal attached"
      description={
        hasSessions
          ? 'Pick a tmux session in the sidebar or start a new one.'
          : 'Start a persistent tmux session. It keeps running when you detach or quit TermHub.'
      }
      actions={newSession}
    />
  );
}
