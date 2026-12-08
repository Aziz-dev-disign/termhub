import { AlertTriangle, LayoutGrid } from 'lucide-react';

import { Badge } from '@renderer/components/ui/badge';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { ScrollArea } from '@renderer/components/ui/scroll-area';
import { AGENT_LABEL } from '@renderer/lib/session-status';
import { activeClaudeSessions, buildProjectOverviews } from '@renderer/lib/home-overview';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';

import { ProjectOverviewCard } from './ProjectOverviewCard';

function formatTime(epochMs: number | null): string {
  if (epochMs === null) return '—';
  return new Date(epochMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/**
 * Home overview (Phase 11): every project at a glance, with its live
 * sessions, active agents and Git branch — all from data already loaded by
 * the projects/sessions stores, no new IPC call. Deliberately excludes any
 * token/cost figure and conversation history (CAHIER_DES_CHARGES §16,
 * decided with the user 2026-12-08).
 */
export function HomeView({ visible }: { visible: boolean }) {
  const projects = useProjectsStore((s) => s.projects);
  const projectsLoaded = useProjectsStore((s) => s.loaded);
  const projectsError = useProjectsStore((s) => s.error);
  const sessions = useSessionsStore((s) => s.sessions);
  const sessionsLoaded = useSessionsStore((s) => s.loaded);
  const select = useProjectsStore((s) => s.select);
  const navigate = useUiStore((s) => s.navigate);

  if (!visible) return null;

  const loaded = projectsLoaded && sessionsLoaded;
  const error = projectsError;

  const openProject = (projectId: string): void => {
    void select(projectId);
    navigate('project');
  };

  const overviews = loaded ? buildProjectOverviews(projects, sessions) : [];
  const claudeSessions = loaded ? activeClaudeSessions(projects, sessions) : [];
  const recoveryTotal = overviews.reduce((n, o) => n + o.sessionsByStatus.recovery_required, 0);
  const liveTotal = overviews.reduce((n, o) => n + o.sessionsByStatus.running + o.sessionsByStatus.detached, 0);

  return (
    <section data-testid="view-home" aria-label="Home" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="app-drag flex h-titlebar shrink-0 items-center gap-2 border-b border-border-subtle pr-2.5 pl-4">
        <h1 className="flex-1 text-base font-semibold tracking-tight">Home</h1>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-5 py-5">
          {error ? (
            <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm">
              <AlertTriangle className="size-3.5 shrink-0 text-destructive" />
              <span className="text-muted-foreground select-text">Projects could not be loaded: {error.message}</span>
            </div>
          ) : !loaded ? (
            <p className="text-sm text-subtle-foreground">Loading…</p>
          ) : projects.length === 0 ? (
            <EmptyState
              icon={<LayoutGrid />}
              title="No project yet"
              description="Add a project folder from the sidebar to see it here."
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" data-testid="home-summary">
                <span>
                  <span className="font-mono tabular-nums text-foreground">{projects.length}</span> projects
                </span>
                <span aria-hidden>·</span>
                <span>
                  <span className="font-mono tabular-nums text-foreground">{liveTotal}</span> live sessions
                </span>
                {recoveryTotal > 0 ? (
                  <Badge variant="warning" data-testid="home-recovery-total">
                    <AlertTriangle />
                    {recoveryTotal} to recover
                  </Badge>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="home-project-grid">
                {overviews.map((overview) => (
                  <ProjectOverviewCard
                    key={overview.project.id}
                    overview={overview}
                    onOpen={() => openProject(overview.project.id)}
                  />
                ))}
              </div>

              <section aria-labelledby="home-claude-sessions-heading" className="flex flex-col gap-2">
                <h2 id="home-claude-sessions-heading" className="text-sm font-semibold text-foreground">
                  Active {AGENT_LABEL['claude-code']} sessions
                </h2>
                {claudeSessions.length === 0 ? (
                  <p className="text-sm text-subtle-foreground">No active Claude Code session.</p>
                ) : (
                  <ul className="flex flex-col gap-1" data-testid="home-claude-sessions">
                    {claudeSessions.map(({ session, projectName }) => (
                      <li
                        key={session.id}
                        className="flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface px-3 py-1.5 text-sm"
                      >
                        <span className="min-w-0 truncate">
                          <span className="font-medium">{session.name}</span>
                          <span className="text-muted-foreground"> · {projectName}</span>
                        </span>
                        <span className="shrink-0 font-mono text-xs text-subtle-foreground">
                          {formatTime(session.lastActiveAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </ScrollArea>
    </section>
  );
}
