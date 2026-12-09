import { FolderOpen } from 'lucide-react';

import { GitPanel } from '@renderer/components/git/GitPanel';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { ScrollArea } from '@renderer/components/ui/scroll-area';
import { useSelectedProject } from '@renderer/stores/projects-store';

import { ProjectHeader } from './ProjectHeader';
import { ProjectSessions } from './ProjectSessions';
import { ProjectUnavailableBanner } from './ProjectUnavailableBanner';
import { useMessages } from '@renderer/stores/language-store';

/** Main area for the selected project: identity, folder state, saved sessions, read-only Git status. */
export function ProjectView() {
  const t = useMessages().projects.view;
  const project = useSelectedProject();

  if (!project) {
    return (
      <section data-testid="project-view-empty" aria-label={t.emptyLabel} className="flex min-h-0 flex-1 flex-col">
        <div className="app-drag h-titlebar shrink-0 border-b border-border-subtle" />
        <EmptyState
          icon={<FolderOpen />}
          title={t.emptyTitle}
          description={t.emptyDescription}
        />
      </section>
    );
  }

  return (
    <section
      data-testid="project-view"
      data-project-id={project.id}
      aria-label={t.ariaLabel(project.name)}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <ProjectHeader project={project} />
      <ScrollArea className="flex-1">
        <div className="mx-auto grid w-full max-w-3xl gap-4 px-5 py-5">
          {project.availability !== 'available' ? <ProjectUnavailableBanner project={project} /> : null}
          <ProjectSessions projectId={project.id} />
          <GitPanel projectId={project.id} />
        </div>
      </ScrollArea>
    </section>
  );
}
