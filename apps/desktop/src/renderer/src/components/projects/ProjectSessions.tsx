import type { TermHubSession } from '@termhub/shared';
import { AlertTriangle, History, Play, Plus, RotateCw } from 'lucide-react';

import { SessionStatusBadge } from '@renderer/components/sessions/SessionStatusBadge';
import { Button } from '@renderer/components/ui/button';
import { Panel, PanelHeader } from '@renderer/components/ui/panel';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { openInWorkspace } from '@renderer/lib/open-in-workspace';
import { AGENT_LABEL, isLiveSession, SESSION_STATUS_META } from '@renderer/lib/session-status';
import { openTargetPhrase, optionClickHint } from '@renderer/lib/workspace-preferences';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';
import type { Language } from '@termhub/shared/language';
import { errorMessage } from '@renderer/lib/app-error';
import { formatDateTime } from '@renderer/lib/i18n/format';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

function formatDate(language: Language, epochMs: number | null): string {
  if (epochMs === null) return '—';
  return formatDateTime(language, epochMs, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** TermHub sessions of a project, with their reconciled status and an open action. */
export function ProjectSessions({ projectId }: { projectId: string }) {
  const m = useMessages();
  const language = useLanguage();
  const t = m.projects.sessions;
  const all = useSessionsStore((s) => s.sessions);
  const loaded = useSessionsStore((s) => s.loaded);
  const error = useSessionsStore((s) => s.error);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const load = useSessionsStore((s) => s.load);
  const openDialog = useSessionsStore((s) => s.openDialog);
  const sessions = all.filter((x) => x.projectId === projectId);
  const state = error ? 'error' : loaded ? 'ready' : 'loading';
  const ready = state === 'ready';

  return (
    <Panel data-testid="project-sessions" data-count={ready ? sessions.length : undefined} data-status={state}>
      <PanelHeader
        title={t.title}
        description={t.description}
        aside={
          <div className="flex items-center gap-2">
            {ready ? (
              <span className="font-mono text-xs text-muted-foreground tabular-nums">{sessions.length}</span>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              data-testid="project-new-session-btn"
              disabled={!databaseAvailable}
              onClick={() => openDialog({ kind: 'new', projectId })}
            >
              <Plus />
              {t.newSession}
            </Button>
          </div>
        }
      />
      {error ? (
        <div
          role="alert"
          data-testid="project-sessions-error"
          data-error-code={error.code}
          className="flex items-start gap-2 px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1 break-words text-muted-foreground select-text">
            {t.loadFailed(errorMessage(error, language))}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 rounded-sm text-xs text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3"
          >
            <RotateCw />
            {t.retry}
          </button>
        </div>
      ) : !ready ? (
        <p className="px-4 py-3 text-sm text-subtle-foreground">{t.loading}</p>
      ) : !databaseAvailable ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {t.databaseUnavailable}
        </p>
      ) : sessions.length === 0 ? (
        <div data-testid="project-sessions-empty" className="flex items-center gap-3 px-4 py-5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground [&_svg]:size-4">
            <History />
          </div>
          <div className="text-sm">
            <p className="text-foreground/90">{t.emptyTitle}</p>
            <p className="text-muted-foreground">{t.emptyDescription}</p>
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

/**
 * "Open" shows the session where Settings > Workspace & Sessions > Open
 * sessions in says (like the sidebar rows); ⌥-click the other way. Never
 * starts or restarts anything.
 */
function SessionRow({ session }: { session: TermHubSession }) {
  const m = useMessages();
  const language = useLanguage();
  const t = m.projects.sessions;
  const openSessionIn = useWorkspacePreferencesStore((s) => s.preferences.openSessionIn);
  const meta = SESSION_STATUS_META[session.status];
  const live = isLiveSession(session);
  return (
    <li
      data-testid="project-session-item"
      data-session-id={session.id}
      data-status={session.status}
      className="flex items-center gap-3 px-4 py-2"
    >
      <StatusIndicator state={meta.indicator} label={m.sessions.status[session.status].label} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base text-foreground/90">{session.name}</p>
        <p className="truncate font-mono text-2xs text-subtle-foreground" title={session.workingDirectory}>
          {session.workingDirectory}
        </p>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground">{AGENT_LABEL[session.agentType]}</span>
      <SessionStatusBadge status={session.status} testId="project-session-status" />
      <span className="w-24 shrink-0 text-right font-mono text-2xs text-subtle-foreground tabular-nums">
        {formatDate(language, session.lastActiveAt ?? session.updatedAt)}
      </span>
      <Button
        size="sm"
        variant="ghost"
        data-testid="project-session-open"
        title={`${t.openTitle(openTargetPhrase(openSessionIn, false, m.workspace), live)}\n${optionClickHint(openSessionIn, m.workspace)}`}
        onClick={(event) => void openInWorkspace({ kind: 'session', sessionId: session.id }, event.altKey)}
      >
        <Play />
        {t.open}
      </Button>
    </li>
  );
}
