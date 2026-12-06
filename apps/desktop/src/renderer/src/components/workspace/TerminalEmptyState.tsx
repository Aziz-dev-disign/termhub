import { AlertTriangle, CircleSlash, Loader2, Plug, Plus, RotateCcw, SquareTerminal, Unplug } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import type { ShownSession } from '@renderer/hooks/use-shown-session';
import { isLiveSession } from '@renderer/lib/session-status';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useEngineStatus } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

/** What the Workspace shows when no visual client is attached (and the shown session is not an ended one). */
export function TerminalEmptyState({ shown }: { shown: ShownSession }) {
  const status = useTerminalStore((s) => s.status);
  const exit = useTerminalStore((s) => s.lastExit);
  const busy = useTerminalStore((s) => s.busy);
  const attach = useTerminalStore((s) => s.attach);
  const targetSessionName = useTerminalStore((s) => s.targetSessionName);
  const hasSessions = useSessionsStore((s) => s.sessions.length + s.unlinked.length > 0);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const openDialog = useSessionsStore((s) => s.openDialog);
  const hasProjects = useProjectsStore((s) => s.projects.length > 0);
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const engine = useEngineStatus();

  const label = shown.record?.name ?? shown.tmuxName ?? 'session';
  const sessionLabel = shown.record ? (
    <span className="text-foreground/85">{shown.record.name}</span>
  ) : (
    <span className="font-mono text-foreground/85">{shown.tmuxName}</span>
  );
  /** tmux name to attach to, when the shown session still exists. */
  const attachable =
    shown.record !== null
      ? isLiveSession(shown.record)
        ? shown.record.tmuxSessionName
        : null
      : (shown.unlinked?.name ?? null);

  const canCreate = engine.state === 'ok' && databaseAvailable && hasProjects;
  const newSession = (
    <Button
      variant={attachable ? 'outline' : 'default'}
      data-testid="empty-new-session-btn"
      disabled={!canCreate}
      title={
        !hasProjects ? 'Add a project first (⌘⇧N).' : !databaseAvailable ? 'The database is unavailable.' : 'New session (⌘N)'
      }
      onClick={() => openDialog({ kind: 'new', projectId: selectedProjectId })}
    >
      <Plus />
      New session
    </Button>
  );
  const attachButton = attachable ? (
    <Button data-testid="empty-attach-btn" disabled={busy} onClick={() => void attach(attachable)}>
      <Plug />
      Attach
    </Button>
  ) : null;

  if (status === 'attaching') {
    return (
      <EmptyState
        icon={<Loader2 className="animate-spin text-primary" />}
        title="Attaching…"
        description={<span className={shown.record ? undefined : 'font-mono'}>{shown.record?.name ?? targetSessionName ?? label}</span>}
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

  if (status === 'exited' && attachable) {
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
              {sessionLabel}
              {exitDetail}
            </p>
            <p className="mt-1">The view lost its connection; the tmux session and its processes kept running.</p>
          </>
        }
        actions={
          <>
            <Button data-testid="terminal-exited-reattach-btn" disabled={busy} onClick={() => void attach(attachable)}>
              <RotateCcw />
              Re-attach
            </Button>
            {newSession}
          </>
        }
      />
    );
  }

  if (status === 'ended' && !attachable) {
    // The tmux session is gone; for a TermHub session the "ended" panel takes
    // over as soon as the listing reflects it.
    return (
      <EmptyState
        data-testid="terminal-ended"
        data-session-alive="false"
        icon={<CircleSlash />}
        title="Session ended"
        description={
          <>
            <p>
              {sessionLabel}
              {exitDetail}
            </p>
            <p className="mt-1">The tmux session no longer exists. Its processes are gone.</p>
          </>
        }
        actions={newSession}
      />
    );
  }

  if (attachable) {
    return (
      <EmptyState
        data-testid="terminal-detached"
        icon={<Unplug />}
        title="Not attached"
        description={
          <>
            {sessionLabel} is still running in tmux. Attach to see it, or pick another session.
          </>
        }
        actions={
          <>
            {attachButton}
            {newSession}
          </>
        }
      />
    );
  }

  return (
    <EmptyState
      icon={<SquareTerminal />}
      title="No terminal attached"
      description={
        hasSessions
          ? 'Pick a session in the sidebar or start a new one.'
          : hasProjects
            ? 'Start a persistent session. It keeps running when you detach or quit TermHub.'
            : 'Add a project folder first (⌘⇧N), then start a session in it.'
      }
      actions={newSession}
    />
  );
}
