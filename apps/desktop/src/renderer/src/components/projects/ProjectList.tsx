import type { Project } from '@termhub/shared';
import { AlertTriangle, FolderPlus, Plus, RotateCw, X } from 'lucide-react';

import { UnreadableConflictReviewButton } from '@renderer/components/recovery/UnreadableRecordsDialog';
import { IconButton } from '@renderer/components/ui/icon-button';
import { ScrollArea } from '@renderer/components/ui/scroll-area';
import { matchesProjectQuery } from '@renderer/lib/project-appearance';
import { isUnreadableConflict } from '@renderer/lib/unreadable-records';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';

import { ProjectItem } from './ProjectItem';
import { ProjectSessionsInline } from './ProjectSessionsInline';
import { useProjectExpansion } from './project-expansion';
import { errorMessage } from '@renderer/lib/app-error';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

const SECTION_HEADING = 'text-2xs font-semibold tracking-[0.06em] text-subtle-foreground uppercase';

/** Sidebar section: favorites, then all other projects, filtered by the search. */
export function ProjectList() {
  const t = useMessages().projects.list;
  const projects = useProjectsStore((s) => s.projects);
  const loaded = useProjectsStore((s) => s.loaded);
  const loading = useProjectsStore((s) => s.loading);
  const error = useProjectsStore((s) => s.error);
  const query = useProjectsStore((s) => s.query);
  const startCreate = useProjectsStore((s) => s.startCreate);
  const databaseDown = error?.code === 'DATABASE_UNAVAILABLE';

  return (
    <section aria-labelledby="sidebar-projects-heading" className="flex min-h-0 shrink flex-col">
      <div className="flex h-7 shrink-0 items-center gap-1 pr-2 pl-4">
        <h2 id="sidebar-projects-heading" className={`flex-1 ${SECTION_HEADING}`}>
          {t.heading}
          {loaded && !error ? (
            <span className="ml-1.5 font-mono font-normal tracking-normal tabular-nums">{projects.length}</span>
          ) : null}
        </h2>
        <IconButton
          size="sm"
          label={t.newProject}
          data-testid="new-project-btn"
          disabled={databaseDown}
          onClick={() => void startCreate()}
        >
          <Plus />
        </IconButton>
      </div>

      <ScrollArea className="max-h-[40vh] px-2 pb-2">
        {error ? (
          <ProjectsError />
        ) : !loaded ? (
          <p className="px-2.5 py-2 text-sm text-subtle-foreground">{loading ? t.loading : null}</p>
        ) : (
          <div data-testid="project-list" data-count={projects.length}>
            {projects.length === 0 ? (
              <button
                type="button"
                onClick={() => void startCreate()}
                className="app-no-drag flex w-full items-center gap-2 rounded-md border border-dashed border-border px-2.5 py-2 text-left text-sm text-muted-foreground outline-none transition-colors hover:border-border-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <FolderPlus className="size-3.5 shrink-0" />
                {t.addFolder}
              </button>
            ) : (
              <FilteredProjects projects={projects} query={query} />
            )}
          </div>
        )}
        <ActionError />
      </ScrollArea>
    </section>
  );
}

function FilteredProjects({ projects, query }: { projects: Project[]; query: string }) {
  const t = useMessages().projects.list;
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const select = useProjectsStore((s) => s.select);
  const projectViewShown = useUiStore((s) => s.view === 'project');
  const navigate = useUiStore((s) => s.navigate);
  const expanded = useProjectExpansion((s) => s.expanded);
  const toggleExpand = useProjectExpansion((s) => s.toggle);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const openSessionDialog = useSessionsStore((s) => s.openDialog);
  const sessionDialogOpen = useSessionsStore((s) => s.dialog !== null);
  const projectDialogOpen = useProjectsStore((s) => s.dialog !== null);

  const quickCreateDisabledReason = databaseAvailable
    ? null
    : t.databaseUnavailableCreate;
  const onQuickCreate = (projectId: string): void => {
    if (sessionDialogOpen || projectDialogOpen) return;
    openSessionDialog({ kind: 'new', projectId });
  };

  const visible = projects.filter((p) => matchesProjectQuery(p, query));
  const favorites = visible.filter((p) => p.isFavorite);
  const others = visible.filter((p) => !p.isFavorite);

  const onSelect = (projectId: string): void => {
    navigate('project');
    if (projectId !== selectedProjectId) void select(projectId);
  };

  const renderItems = (items: Project[]) => (
    <ul className="space-y-px">
      {items.map((project) => (
        <li key={project.id}>
          <ProjectItem
            project={project}
            selected={project.id === selectedProjectId}
            emphasized={projectViewShown}
            onSelect={onSelect}
            expanded={expanded.has(project.id)}
            onToggleExpand={toggleExpand}
            onQuickCreate={onQuickCreate}
            quickCreateDisabledReason={quickCreateDisabledReason}
          />
          {expanded.has(project.id) ? <ProjectSessionsInline projectId={project.id} /> : null}
        </li>
      ))}
    </ul>
  );

  if (visible.length === 0) {
    return (
      <p data-testid="project-search-empty" className="px-2.5 py-2 text-sm break-words text-subtle-foreground">
        {t.noMatch(query.trim())}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {favorites.length > 0 ? (
        <div data-testid="project-favorites-section" role="group" aria-label={t.favorites}>
          <p className={`px-2.5 pt-0.5 pb-1 ${SECTION_HEADING} text-[9px]`}>{t.favorites}</p>
          {renderItems(favorites)}
        </div>
      ) : null}
      {others.length > 0 ? (
        <div role="group" aria-label={favorites.length > 0 ? t.otherProjects : t.heading}>
          {favorites.length > 0 ? (
            <p className={`px-2.5 pt-0.5 pb-1 ${SECTION_HEADING} text-[9px]`}>{t.allProjects}</p>
          ) : null}
          {renderItems(others)}
        </div>
      ) : null}
    </div>
  );
}

function ProjectsError() {
  const t = useMessages().projects.list;
  const language = useLanguage();
  const error = useProjectsStore((s) => s.error);
  const load = useProjectsStore((s) => s.load);
  const loading = useProjectsStore((s) => s.loading);
  if (!error) return null;
  const databaseDown = error.code === 'DATABASE_UNAVAILABLE';
  return (
    <div
      role="alert"
      data-testid="projects-error"
      data-error-code={error.code}
      className="mx-0.5 grid gap-1.5 rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-2 text-sm"
    >
      <p className="flex items-center gap-1.5 font-medium text-destructive">
        <AlertTriangle className="size-3.5 shrink-0" />
        {databaseDown ? t.databaseUnavailable : t.loadFailed}
      </p>
      <p className="break-words text-muted-foreground select-text">
        {databaseDown ? t.databaseUnavailableDetail : errorMessage(error, language)}
      </p>
      <button
        type="button"
        disabled={loading}
        onClick={() => void load()}
        className="app-no-drag inline-flex w-fit items-center gap-1 rounded-sm text-xs text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 [&_svg]:size-3"
      >
        <RotateCw className={loading ? 'animate-spin' : undefined} />
        {t.retry}
      </button>
    </div>
  );
}

function ActionError() {
  const t = useMessages().projects.list;
  const language = useLanguage();
  const actionError = useProjectsStore((s) => s.actionError);
  const clear = useProjectsStore((s) => s.clearActionError);
  if (!actionError) return null;
  return (
    <div
      role="alert"
      data-testid="projects-action-error"
      data-error-code={actionError.code}
      className="mx-0.5 mt-2 flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/8 py-1.5 pr-1 pl-2 text-xs"
    >
      <AlertTriangle className="mt-px size-3 shrink-0 text-destructive" />
      <span className="grid min-w-0 flex-1 gap-1.5">
        <span className="break-words text-foreground/85 select-text">{errorMessage(actionError, language)}</span>
        {isUnreadableConflict(actionError) ? <UnreadableConflictReviewButton /> : null}
      </span>
      <IconButton size="sm" label={t.dismiss} onClick={clear}>
        <X />
      </IconButton>
    </div>
  );
}
