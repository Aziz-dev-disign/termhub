import { useState } from 'react';
import type { Project } from '@termhub/shared';
import { MoreHorizontal } from 'lucide-react';

import { cn } from '@renderer/lib/utils';

import { ProjectAvatar } from './ProjectAvatar';
import { ProjectMenu } from './ProjectMenu';

const AVAILABILITY_HINT: Record<Project['availability'], string | null> = {
  available: null,
  missing: 'Folder not found',
  inaccessible: 'Folder not accessible',
};

interface ProjectItemProps {
  project: Project;
  selected: boolean;
  /** The project view is on screen (stronger highlight). */
  emphasized: boolean;
  onSelect: (projectId: string) => void;
}

/** One project row in the sidebar: select on click, actions in the "⋯" / context menu. */
export function ProjectItem({ project, selected, emphasized, onSelect }: ProjectItemProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const hint = AVAILABILITY_HINT[project.availability];
  const unavailable = hint !== null;
  const title = hint ? `${hint}: ${project.path}` : project.path;

  return (
    <div
      data-testid="project-item"
      data-project-id={project.id}
      data-project-name={project.name}
      data-availability={project.availability}
      data-favorite={project.isFavorite ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
      className={cn(
        'group relative flex h-8 items-center rounded-md transition-colors',
        selected && emphasized ? 'bg-primary/12' : selected ? 'bg-surface-3/80' : 'hover:bg-surface-3',
        menuOpen && !selected && 'bg-surface-3',
      )}
    >
      {selected && emphasized ? (
        <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-primary" />
      ) : null}
      <button
        type="button"
        title={title}
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(project.id)}
        className="app-no-drag flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md pr-7 pl-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ProjectAvatar project={project} />
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-base',
            unavailable ? 'text-muted-foreground' : selected ? 'text-foreground' : 'text-foreground/85',
          )}
        >
          {project.name}
          {unavailable ? <span className="sr-only"> ({hint})</span> : null}
        </span>
        {project.liveSessionCount > 0 ? (
          <span
            className="shrink-0 font-mono text-2xs text-success tabular-nums group-hover:opacity-0"
            title={`${project.liveSessionCount} live`}
          >
            {project.liveSessionCount}
          </span>
        ) : null}
      </button>
      <ProjectMenu project={project} open={menuOpen} onOpenChange={setMenuOpen}>
        <button
          type="button"
          aria-label={`Actions for ${project.name}`}
          title="Actions"
          data-testid="project-menu-btn"
          className={cn(
            'app-no-drag absolute right-1 inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none transition-opacity',
            'hover:bg-surface-4 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5',
            menuOpen ? 'bg-surface-4 text-foreground opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
        >
          <MoreHorizontal />
        </button>
      </ProjectMenu>
    </div>
  );
}
