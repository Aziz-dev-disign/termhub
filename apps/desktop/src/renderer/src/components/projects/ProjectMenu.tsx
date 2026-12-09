import type { ReactNode } from 'react';
import type { Project } from '@termhub/shared';
import { FolderSearch, Palette, Pencil, Star, StarOff, Trash2 } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useUiStore } from '@renderer/stores/ui-store';

interface ProjectMenuProps {
  project: Project;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The "⋯" trigger button. */
  children: ReactNode;
}

/** Per-project actions, opened from the "⋯" button or a right click on the item. */
export function ProjectMenu({ project, open, onOpenChange, children }: ProjectMenuProps) {
  const openDialog = useProjectsStore((s) => s.openDialog);
  const toggleFavorite = useProjectsStore((s) => s.toggleFavorite);
  const locateWithPicker = useProjectsStore((s) => s.locateWithPicker);
  const unavailable = project.availability !== 'available';

  const locate = async (): Promise<void> => {
    const error = await locateWithPicker(project.id);
    if (error) useProjectsStore.setState({ actionError: error });
  };

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" aria-label={`${project.name} actions`}>
        <DropdownMenuItem
          data-testid="project-menu-edit"
          onSelect={() => openDialog({ kind: 'edit', projectId: project.id })}
        >
          <Pencil />
          Edit…
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid="project-menu-appearance"
          onSelect={() => useUiStore.getState().openAppearanceSettings({ kind: 'project', projectId: project.id })}
        >
          <Palette />
          Terminal appearance…
        </DropdownMenuItem>
        <DropdownMenuItem data-testid="project-menu-favorite" onSelect={() => void toggleFavorite(project.id)}>
          {project.isFavorite ? <StarOff /> : <Star />}
          {project.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
        </DropdownMenuItem>
        {unavailable ? (
          <DropdownMenuItem data-testid="project-menu-locate" onSelect={() => void locate()}>
            <FolderSearch />
            Locate folder…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          data-testid="project-menu-remove"
          onSelect={() => openDialog({ kind: 'delete', projectId: project.id })}
        >
          <Trash2 />
          Remove from TermHub…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
