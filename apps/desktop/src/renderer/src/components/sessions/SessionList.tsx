import { Fragment, type ReactNode } from 'react';
import type { Project, TermHubSession } from '@termhub/shared';
import { AlertTriangle, Plus, RefreshCw, RotateCw } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { ScrollArea } from '@renderer/components/ui/scroll-area';
import { openInWorkspace } from '@renderer/lib/open-in-workspace';
import { cn } from '@renderer/lib/utils';
import { useProjectsStore, useSelectedProject } from '@renderer/stores/projects-store';
import { sidebarSessions, useSessionsStore } from '@renderer/stores/sessions-store';

import { SessionItem } from './SessionItem';
import { UnlinkedSessions } from './UnlinkedSessions';

const SECTION_HEADING = 'text-2xs font-semibold tracking-[0.06em] text-subtle-foreground uppercase';

/** Hook shared by the sidebar and the ⌘1…⌘9 shortcut: sessions in sidebar order. */
export function useSidebarSessions(): TermHubSession[] {
  const sessions = useSessionsStore((s) => s.sessions);
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const projects = useProjectsStore((s) => s.projects);
  return sidebarSessions(
    sessions,
    selectedProjectId,
    projects.map((p) => p.id),
  );
}

/** Why "New session" is unavailable, or null when it is available. */
export function newSessionDisabledReason(
  project: Project | null,
  databaseAvailable: boolean,
): string | null {
  if (!databaseAvailable) return 'The database is unavailable: sessions cannot be created.';
  if (!project) return 'Select a project to create a session in it.';
  return null;
}

/**
 * Sidebar section: TermHub sessions of the selected project (or every session
 * grouped by project when none is selected), then unlinked tmux sessions.
 */
export function SessionList() {
  const project = useSelectedProject();
  const projects = useProjectsStore((s) => s.projects);
  const visible = useSidebarSessions();
  const loaded = useSessionsStore((s) => s.loaded);
  const loading = useSessionsStore((s) => s.loading);
  const error = useSessionsStore((s) => s.error);
  const reconciled = useSessionsStore((s) => s.reconciled);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const activeSessionId = useSessionsStore((s) => s.activeSessionId);
  const load = useSessionsStore((s) => s.load);
  const openDialog = useSessionsStore((s) => s.openDialog);

  const disabledReason = newSessionDisabledReason(project, databaseAvailable);
  const onSelect = (sessionId: string, { optionHeld }: { optionHeld: boolean }): void =>
    void openInWorkspace({ kind: 'session', sessionId }, optionHeld);
  const projectName = (id: string): string => projects.find((p) => p.id === id)?.name ?? 'Unknown project';

  const renderItem = (session: TermHubSession, index: number) => (
    <li key={session.id}>
      <SessionItem
        session={session}
        active={session.id === activeSessionId}
        shortcutIndex={index < 9 ? index + 1 : null}
        onSelect={onSelect}
      />
    </li>
  );

  return (
    <section
      data-testid="session-list"
      data-project-id={project?.id ?? ''}
      data-count={loaded ? visible.length : undefined}
      aria-labelledby="sidebar-sessions-heading"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex h-7 shrink-0 items-center gap-1 pr-2 pl-4">
        <h2 id="sidebar-sessions-heading" className={cn('flex min-w-0 flex-1 items-baseline', SECTION_HEADING)}>
          <span className="truncate" title={project ? `Sessions of ${project.name}` : 'All sessions'}>
            {project ? project.name : 'All sessions'}
          </span>
          {loaded ? (
            <span className="ml-1.5 shrink-0 font-mono font-normal tracking-normal tabular-nums">{visible.length}</span>
          ) : null}
        </h2>
        <IconButton
          size="sm"
          label="Refresh sessions"
          data-testid="refresh-sessions-btn"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw className={cn(loading && 'animate-spin')} />
        </IconButton>
        <IconButton
          size="sm"
          label={disabledReason ?? 'New session (⌘N)'}
          data-testid="new-session-btn"
          disabled={disabledReason !== null}
          onClick={() => openDialog({ kind: 'new', projectId: project?.id ?? null })}
        >
          <Plus />
        </IconButton>
      </div>

      <ScrollArea className="flex-1 px-2 pb-2">
        {error ? <ListingError /> : null}
        {loaded && !databaseAvailable ? (
          <Notice testId="sessions-database-unavailable" tone="destructive">
            Database unavailable: saved sessions cannot be listed. Running tmux sessions appear as unlinked
            below and can still be attached.
          </Notice>
        ) : null}
        {loaded && !reconciled ? (
          <Notice testId="sessions-not-reconciled" tone="warning">
            tmux is unavailable: statuses are the last known ones and may be outdated.
          </Notice>
        ) : null}

        {!loaded ? (
          <p className="px-2.5 py-2 text-sm text-subtle-foreground">{loading ? 'Loading…' : null}</p>
        ) : !databaseAvailable ? null : visible.length === 0 ? (
          <p data-testid="session-list-empty" className="px-2.5 py-2 text-sm text-subtle-foreground">
            {project ? 'No sessions in this project yet. Press ⌘N to create one.' : 'No sessions yet. Select a project to create one.'}
          </p>
        ) : project ? (
          <ul className="space-y-px">{visible.map(renderItem)}</ul>
        ) : (
          <ul className="space-y-px">
            {visible.map((session, index) => (
              <Fragment key={session.id}>
                {index === 0 || visible[index - 1]?.projectId !== session.projectId ? (
                  <li
                    aria-hidden
                    data-testid="session-group-label"
                    className={cn('truncate px-2.5 pb-0.5 text-2xs text-subtle-foreground', index > 0 && 'pt-2')}
                  >
                    {projectName(session.projectId)}
                  </li>
                ) : null}
                {renderItem(session, index)}
              </Fragment>
            ))}
          </ul>
        )}

        <UnlinkedSessions />
      </ScrollArea>
    </section>
  );
}

function Notice({
  testId,
  tone,
  children,
}: {
  testId: string;
  tone: 'warning' | 'destructive';
  children: ReactNode;
}) {
  return (
    <p
      role="status"
      data-testid={testId}
      className={cn(
        'mx-0.5 mb-2 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs break-words text-foreground/85',
        tone === 'warning' ? 'border-warning/30 bg-warning/8' : 'border-destructive/30 bg-destructive/8',
      )}
    >
      <AlertTriangle
        className={cn('mt-px size-3 shrink-0', tone === 'warning' ? 'text-warning' : 'text-destructive')}
      />
      <span>{children}</span>
    </p>
  );
}

function ListingError() {
  const error = useSessionsStore((s) => s.error);
  const load = useSessionsStore((s) => s.load);
  const loading = useSessionsStore((s) => s.loading);
  if (!error) return null;
  return (
    <div
      role="alert"
      data-testid="sessions-error"
      data-error-code={error.code}
      className="mx-0.5 mb-2 grid gap-1 rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-2 text-xs"
    >
      <p className="flex items-center gap-1.5 font-medium text-destructive">
        <AlertTriangle className="size-3 shrink-0" />
        Sessions could not be listed
      </p>
      <p className="break-words text-muted-foreground select-text">{error.message}</p>
      <button
        type="button"
        disabled={loading}
        onClick={() => void load()}
        className="app-no-drag inline-flex w-fit items-center gap-1 rounded-sm text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 [&_svg]:size-3"
      >
        <RotateCw className={loading ? 'animate-spin' : undefined} />
        Retry
      </button>
    </div>
  );
}
