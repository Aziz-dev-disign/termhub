import { useEffect, useMemo } from 'react';
import type { TermHubSession } from '@termhub/shared';
import { History, MessageSquareReply, RotateCcw, Trash2, X } from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { Button } from '@renderer/components/ui/button';
import { IconButton } from '@renderer/components/ui/icon-button';
import { findAgent, isAgentSession, supportsLaunchMode } from '@renderer/lib/agents';
import { interruptedSessions, lastActiveLabel, startupSummary } from '@renderer/lib/recovery';
import { useAgentsStore } from '@renderer/stores/agents-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useEngineStatus } from '@renderer/stores/system-store';

import { RestartAllDialog } from './RestartAllDialog';

/**
 * Phase 8: sessions lost with their tmux server (Mac restart, server killed).
 * Shown once per launch when there are any, reopenable from the status bar
 * badge. Floats over the main area so it never resizes an attached terminal.
 * Every action is explicit: nothing is restarted from here without a click
 * and a confirmation dialog.
 */
export function RecoveryPanel() {
  const open = useRecoveryStore((s) => s.panelOpen);
  const grouped = useRecoveryStore((s) => s.groupedRestart);
  const dismiss = useRecoveryStore((s) => s.dismissPanel);
  const openGroupedRestart = useRecoveryStore((s) => s.openGroupedRestart);
  const sessions = useSessionsStore((s) => s.sessions);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const interrupted = useMemo(() => interruptedSessions(sessions), [sessions]);
  const engine = useEngineStatus();
  const loadAgents = useAgentsStore((s) => s.load);

  const hasAgentSession = interrupted.some((s) => isAgentSession(s.agentType));
  useEffect(() => {
    if (open && hasAgentSession) void loadAgents();
  }, [open, hasAgentSession, loadAgents]);

  // Everything handled (restarted or deleted) and no result to show: close.
  const nothingLeft = interrupted.length === 0 && grouped.phase === 'idle';
  useEffect(() => {
    if (open && nothingLeft) dismiss();
  }, [open, nothingLeft, dismiss]);

  if (!open || !databaseAvailable) return null;

  const count = interrupted.length;
  const engineOk = engine.state === 'ok';

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="recovery-panel-title"
      data-testid="recovery-panel"
      data-count={count}
      className="animate-in fade-in slide-in-from-top-2 absolute top-[calc(var(--spacing-titlebar)+8px)] right-3 z-30 flex max-h-[calc(100%-5rem)] w-[min(34rem,calc(100%-1.5rem))] flex-col rounded-lg border border-warning/30 bg-surface shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
    >
      <header className="flex items-start gap-2.5 border-b border-border-subtle px-3.5 py-3">
        <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-warning/30 bg-warning/8 text-warning [&_svg]:size-3.5">
          <History />
        </div>
        <div className="min-w-0 flex-1">
          <h2 id="recovery-panel-title" className="text-base font-medium tracking-tight">
            {count} interrupted {count === 1 ? 'session' : 'sessions'}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            These sessions were stopped when the tmux server ended (for example after a Mac restart). Their processes
            and in-memory state are gone; nothing has been restarted.
          </p>
        </div>
        <IconButton label="Dismiss (reopen from the status bar)" data-testid="recovery-dismiss-btn" onClick={dismiss}>
          <X />
        </IconButton>
      </header>

      {count > 0 ? (
        <ul className="min-h-0 flex-1 divide-y divide-border-subtle/70 overflow-y-auto">
          {interrupted.map((session) => (
            <RecoveryItem key={session.id} session={session} engineOk={engineOk} />
          ))}
        </ul>
      ) : (
        <p className="px-3.5 py-3 text-sm text-muted-foreground">No interrupted session left.</p>
      )}

      <footer className="flex items-center gap-2 border-t border-border-subtle px-3.5 py-2.5">
        <p className="min-w-0 flex-1 text-2xs text-subtle-foreground">
          Restart starts a new shell in the session&apos;s working directory. You choose what else runs.
        </p>
        <Button
          variant="outline"
          size="sm"
          data-testid="recovery-restart-all-btn"
          disabled={!engineOk || count === 0}
          title={engineOk ? undefined : 'tmux is unavailable'}
          onClick={openGroupedRestart}
        >
          <RotateCcw />
          Restart all as plain shells…
        </Button>
      </footer>

      {grouped.phase !== 'idle' ? <RestartAllDialog /> : null}
    </section>
  );
}

function RecoveryItem({ session, engineOk }: { session: TermHubSession; engineOk: boolean }) {
  const openDialog = useSessionsStore((s) => s.openDialog);
  const requestDelete = useSessionsStore((s) => s.requestDelete);
  const projectName = useProjectsStore((s) => s.projects.find((p) => p.id === session.projectId)?.name ?? null);
  const agents = useAgentsStore((s) => s.agents);
  const agentSession = isAgentSession(session.agentType);
  const info = agentSession ? findAgent(agents, session.agentType) : null;
  // Resume is offered only with a recorded conversation id and when the agent
  // is not known to be unable to resume (Main validates again).
  const canOfferResume =
    agentSession &&
    session.externalSessionId !== null &&
    (info === null || (info.status === 'available' && supportsLaunchMode(info.capabilities, 'resume')));
  const summary = startupSummary(session);

  return (
    <li data-testid="recovery-item" data-session-id={session.id} className="grid gap-1.5 px-3.5 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <SessionAgent agentType={session.agentType} />
        <span className="min-w-0 truncate text-sm font-medium text-foreground/90" title={session.name}>
          {session.name}
        </span>
        {projectName ? <span className="shrink-0 truncate text-xs text-muted-foreground">{projectName}</span> : null}
        <span className="flex-1" />
        <span
          className="shrink-0 text-2xs text-subtle-foreground"
          title={session.lastActiveAt !== null ? new Date(session.lastActiveAt).toLocaleString() : undefined}
        >
          {lastActiveLabel(session.lastActiveAt, Date.now())}
        </span>
      </div>
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <span
          className={
            session.startupUnreadable
              ? 'shrink-0 text-warning'
              : 'max-w-[45%] shrink-0 truncate font-mono text-foreground/75'
          }
          title={summary}
          {...(session.startupUnreadable ? { 'data-testid': 'startup-unreadable-notice' } : {})}
        >
          {session.startupUnreadable ? 'Startup settings unreadable — restarts as a plain shell' : summary}
        </span>
        <span className="min-w-0 truncate font-mono text-subtle-foreground select-text" title={session.workingDirectory}>
          {session.workingDirectory}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          data-testid="recovery-restart-btn"
          disabled={!engineOk}
          onClick={() => openDialog({ kind: 'restart', sessionId: session.id })}
        >
          <RotateCcw />
          Restart…
        </Button>
        {canOfferResume ? (
          <Button
            variant="outline"
            size="sm"
            data-testid="recovery-resume-btn"
            disabled={!engineOk}
            title="Opens the restart dialog with “Resume the recorded conversation” selected"
            onClick={() => openDialog({ kind: 'restart', sessionId: session.id, agentAction: 'resume' })}
          >
            <MessageSquareReply />
            Resume conversation…
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          data-testid="recovery-delete-btn"
          onClick={() => void requestDelete(session.id)}
        >
          <Trash2 />
          Delete metadata…
        </Button>
      </div>
    </li>
  );
}
