import type { AgentType, ProjectSession, SessionStatus } from '@termhub/shared';
import { AlertTriangle, History, RotateCw } from 'lucide-react';

import { Panel, PanelHeader } from '@renderer/components/ui/panel';
import { StatusIndicator, type IndicatorState } from '@renderer/components/ui/status-indicator';
import { useProjectsStore } from '@renderer/stores/projects-store';

const AGENT_LABEL: Record<AgentType, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  shell: 'Shell',
};

const STATUS_META: Record<SessionStatus, { label: string; indicator: IndicatorState }> = {
  running: { label: 'Running', indicator: 'running' },
  detached: { label: 'Detached', indicator: 'detached' },
  process_exited: { label: 'Process exited', indicator: 'process_exited' },
  recovery_required: { label: 'Recovery required', indicator: 'recovery_required' },
  error: { label: 'Error', indicator: 'error' },
};

function formatDate(epochMs: number | null): string {
  if (epochMs === null) return '—';
  return new Date(epochMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Saved TermHub sessions of a project (metadata from the database, read-only here). */
export function ProjectSessions({ projectId }: { projectId: string }) {
  const state = useProjectsStore((s) => s.sessionsByProject[projectId]);
  const loadSessions = useProjectsStore((s) => s.loadSessions);
  const sessions = state?.sessions ?? [];
  const ready = state?.status === 'ready';

  return (
    <Panel data-testid="project-sessions" data-count={ready ? sessions.length : undefined} data-status={state?.status ?? 'loading'}>
      <PanelHeader
        title="Sessions"
        description="Terminal sessions saved for this project."
        aside={
          ready ? (
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{sessions.length}</span>
          ) : null
        }
      />
      {state?.status === 'error' && state.error ? (
        <div
          role="alert"
          data-testid="project-sessions-error"
          data-error-code={state.error.code}
          className="flex items-start gap-2 px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1 break-words text-muted-foreground select-text">
            Sessions could not be loaded: {state.error.message}
          </span>
          <button
            type="button"
            onClick={() => void loadSessions(projectId)}
            className="inline-flex items-center gap-1 rounded-sm text-xs text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3"
          >
            <RotateCw />
            Retry
          </button>
        </div>
      ) : !ready ? (
        <p className="px-4 py-3 text-sm text-subtle-foreground">Loading…</p>
      ) : sessions.length === 0 ? (
        <div data-testid="project-sessions-empty" className="flex items-center gap-3 px-4 py-5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground [&_svg]:size-4">
            <History />
          </div>
          <div className="text-sm">
            <p className="text-foreground/90">No saved sessions for this project yet</p>
            <p className="text-muted-foreground">
              Sessions linked to this project will be listed here, with their agent and state.
            </p>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {sessions.map((session) => (
            <SessionRow key={session.id} session={session} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function SessionRow({ session }: { session: ProjectSession }) {
  const status = STATUS_META[session.status];
  return (
    <li
      data-testid="project-session-item"
      data-session-id={session.id}
      data-status={session.status}
      className="flex items-center gap-3 px-4 py-2"
    >
      <StatusIndicator state={status.indicator} label={status.label} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base text-foreground/90">{session.name}</p>
        <p className="truncate font-mono text-2xs text-subtle-foreground" title={session.workingDirectory}>
          {session.workingDirectory}
        </p>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground">{AGENT_LABEL[session.agentType]}</span>
      <span className="w-24 shrink-0 text-right text-xs text-muted-foreground">{status.label}</span>
      <span className="w-28 shrink-0 text-right font-mono text-2xs text-subtle-foreground tabular-nums">
        {formatDate(session.lastActiveAt ?? session.updatedAt)}
      </span>
    </li>
  );
}
