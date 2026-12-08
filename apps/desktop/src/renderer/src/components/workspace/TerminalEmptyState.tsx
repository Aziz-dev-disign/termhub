import { AlertTriangle, CircleSlash, FolderPlus, Loader2, Plug, Plus, RotateCcw, SquareTerminal, Unplug } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import type { PaneSession } from '@renderer/hooks/use-shown-session';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useEngineStatus } from '@renderer/stores/system-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

import { TerminalArtBackdrop } from './TerminalArtBackdrop';

/** "New session" (or "Add project folder…" when there is no project yet). */
function NewSessionAction({ outline }: { outline: boolean }) {
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const openDialog = useSessionsStore((s) => s.openDialog);
  const hasProjects = useProjectsStore((s) => s.projects.length > 0);
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const startCreateProject = useProjectsStore((s) => s.startCreate);
  const engine = useEngineStatus();
  const canCreate = engine.state === 'ok' && databaseAvailable && hasProjects;

  /**
   * Without any project a session cannot exist (it always belongs to one):
   * the primary action becomes "Add project folder…" instead of a disabled
   * "New session" dead end.
   */
  if (!hasProjects && databaseAvailable) {
    return (
      <Button data-testid="empty-add-project-btn" onClick={() => void startCreateProject()}>
        <FolderPlus />
        Add project folder…
      </Button>
    );
  }
  return (
    <Button
      variant={outline ? 'outline' : 'default'}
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
}

/** The workspace has no tab at all. */
export function WorkspaceEmptyState() {
  const hasSessions = useSessionsStore((s) => s.sessions.length + s.unlinked.length > 0);
  const hasProjects = useProjectsStore((s) => s.projects.length > 0);
  const engine = useEngineStatus();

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
  return (
    <div className="relative h-full">
      <TerminalArtBackdrop />
      <EmptyState
        data-testid="workspace-empty"
        className="relative"
        icon={<SquareTerminal />}
        title="No terminal attached"
        description={
          hasSessions
            ? 'Pick a session in the sidebar (or ⌘K) or start a new one.'
            : hasProjects
              ? 'Start a persistent session. It keeps running when you detach or quit TermHub.'
              : 'Add a project folder first (⌘⇧N), then start a session in it.'
        }
        actions={<NewSessionAction outline={false} />}
      />
    </div>
  );
}

/**
 * What a pane shows when it has no attached client and its session is not an
 * ended TermHub session (that one gets the SessionEndedPanel).
 */
export function TerminalEmptyState({ pane }: { pane: PaneSession }) {
  const attachPane = useWorkspaceStore((s) => s.attachPane);
  const engine = useEngineStatus();
  const { record, tmuxName, client, state } = pane;
  const busy = client?.busy ?? false;
  const exit = client?.sessionName === tmuxName ? (client?.lastExit ?? null) : null;
  const attachError = state === 'error' ? (client?.error ?? null) : null;

  const sessionLabel = record ? (
    <span className="text-foreground/85">{record.name}</span>
  ) : (
    <span className="font-mono text-foreground/85">{tmuxName}</span>
  );
  const attach = (): void => void attachPane(pane.paneId);

  if (state === 'attaching') {
    return (
      <EmptyState
        data-testid="terminal-attaching"
        icon={<Loader2 className="animate-spin text-primary" />}
        title="Attaching…"
        description={<span className={record ? undefined : 'font-mono'}>{record?.name ?? tmuxName}</span>}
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

  if (state === 'ended') {
    // An unlinked tmux session (or a record whose listing has not caught up yet) is gone.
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
        actions={<NewSessionAction outline={false} />}
      />
    );
  }

  if (state === 'exited') {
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
            <Button data-testid="terminal-exited-reattach-btn" disabled={busy} onClick={attach}>
              <RotateCcw />
              Re-attach
            </Button>
            <NewSessionAction outline />
          </>
        }
      />
    );
  }

  // detached / error (the tmux session exists, or the listing is not known yet)
  return (
    <EmptyState
      data-testid="terminal-detached"
      tone={attachError ? 'destructive' : 'default'}
      icon={attachError ? <AlertTriangle /> : <Unplug />}
      title={attachError ? 'Attaching failed' : 'Not attached'}
      description={
        <>
          <p>{sessionLabel} is still running in tmux. Attach to see it, or pick another session.</p>
          {attachError ? (
            <p data-testid="terminal-attach-error" data-error-code={attachError.code} className="mt-1 select-text">
              {attachError.message}
            </p>
          ) : null}
        </>
      }
      actions={
        <>
          <Button data-testid="empty-attach-btn" disabled={busy || pane.live !== true} onClick={attach}>
            <Plug />
            {attachError ? 'Retry' : 'Attach'}
          </Button>
          <NewSessionAction outline />
        </>
      }
    />
  );
}
