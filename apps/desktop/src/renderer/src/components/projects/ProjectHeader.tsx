import type { Project } from '@termhub/shared';
import { MoreHorizontal, Pencil, Star } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@renderer/components/ui/badge';
import { IconButton } from '@renderer/components/ui/icon-button';
import { Separator } from '@renderer/components/ui/separator';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { cn } from '@renderer/lib/utils';
import { useProjectsStore } from '@renderer/stores/projects-store';

import { ProjectAvatar } from './ProjectAvatar';
import { ProjectMenu } from './ProjectMenu';
import { useMessages } from '@renderer/stores/language-store';

/** Badge variant of each folder state (labels: `m.projects.header.availability`). */
const AVAILABILITY_VARIANT: Record<Project['availability'], 'success' | 'warning' | 'destructive'> = {
  available: 'success',
  missing: 'warning',
  inaccessible: 'destructive',
};

/** Title strip of the project view: identity, path, folder state, quick actions. */
export function ProjectHeader({ project }: { project: Project }) {
  const toggleFavorite = useProjectsStore((s) => s.toggleFavorite);
  const openDialog = useProjectsStore((s) => s.openDialog);
  const [menuOpen, setMenuOpen] = useState(false);
  const m = useMessages();
  const t = m.projects.header;

  return (
    <header className="app-drag flex shrink-0 items-center gap-3 border-b border-border-subtle bg-background px-5 pt-3 pb-3.5">
      <ProjectAvatar project={project} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight" title={project.name}>
            {project.name}
          </h1>
          <Badge
            variant={AVAILABILITY_VARIANT[project.availability]}
            data-testid="project-availability"
            data-availability={project.availability}
          >
            {t.availability[project.availability]}
          </Badge>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span
            data-testid="project-path"
            title={project.path}
            className={cn(
              'app-no-drag min-w-0 truncate font-mono select-text',
              project.availability !== 'available' && 'text-warning/90 line-through decoration-warning/40',
            )}
          >
            {project.path}
          </span>
          <Separator orientation="vertical" className="h-3" />
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap" data-testid="project-session-counts">
            <StatusIndicator state={project.liveSessionCount > 0 ? 'running' : 'neutral'} />
            {t.sessionCount(project.sessionCount)}
            {project.liveSessionCount > 0 ? t.liveSuffix(project.liveSessionCount) : ''}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <IconButton
          size="lg"
          label={project.isFavorite ? m.projects.menu.removeFavorite : m.projects.menu.addFavorite}
          data-testid="project-favorite-btn"
          data-favorite={project.isFavorite ? 'true' : 'false'}
          aria-pressed={project.isFavorite}
          onClick={() => void toggleFavorite(project.id)}
          className={project.isFavorite ? 'text-warning hover:text-warning' : undefined}
        >
          <Star className={project.isFavorite ? 'fill-current' : undefined} />
        </IconButton>
        <IconButton
          size="lg"
          label={t.edit}
          data-testid="project-edit-btn"
          onClick={() => openDialog({ kind: 'edit', projectId: project.id })}
        >
          <Pencil />
        </IconButton>
        <ProjectMenu project={project} open={menuOpen} onOpenChange={setMenuOpen}>
          <IconButton size="lg" label={t.more} data-testid="project-view-menu-btn">
            <MoreHorizontal />
          </IconButton>
        </ProjectMenu>
      </div>
    </header>
  );
}
