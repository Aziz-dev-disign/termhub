import { useProjectsStore } from '@renderer/stores/projects-store';

import { DeleteProjectDialog } from './DeleteProjectDialog';
import { ProjectDialog } from './ProjectDialog';

/** Renders the open project dialog, if any (state lives in the projects store). */
export function ProjectDialogs() {
  const dialog = useProjectsStore((s) => s.dialog);
  const closeDialog = useProjectsStore((s) => s.closeDialog);
  const project = useProjectsStore((s) =>
    dialog && dialog.kind !== 'create' ? s.projects.find((p) => p.id === dialog.projectId) : undefined,
  );

  if (!dialog) return null;
  if (dialog.kind === 'create') {
    // Keyed by path: picking another folder starts from a fresh form.
    return <ProjectDialog key={dialog.path} mode="create" path={dialog.path} onClose={closeDialog} />;
  }
  // The project vanished (removed elsewhere): nothing left to edit or delete.
  if (!project) return null;
  if (dialog.kind === 'edit') {
    return <ProjectDialog key={project.id} mode="edit" project={project} onClose={closeDialog} />;
  }
  return <DeleteProjectDialog key={project.id} project={project} onClose={closeDialog} />;
}
