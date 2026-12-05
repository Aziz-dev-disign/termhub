import type { WorkspaceSnapshot } from '@termhub/shared';
import { ProjectNotFoundError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

export interface WorkspaceServiceDeps {
  database: DatabaseProvider;
}

/** Persisted workspace selection (singleton `workspace_state` row). */
export class WorkspaceService {
  constructor(private readonly deps: WorkspaceServiceDeps) {}

  /**
   * The persisted selection. Deleting a project clears it through the FK
   * (ON DELETE SET NULL); a dangling id is still reported as null here
   * (read-only: the row is not rewritten).
   */
  get(): WorkspaceSnapshot {
    const db = requireDatabase(this.deps.database);
    const { selectedProjectId } = db.workspaceState.get();
    if (selectedProjectId !== null && !db.projects.get(selectedProjectId)) return { selectedProjectId: null };
    return { selectedProjectId };
  }

  /** Persists the selected project (null clears the selection). */
  selectProject(projectId: string | null): WorkspaceSnapshot {
    const db = requireDatabase(this.deps.database);
    if (projectId !== null && !db.projects.get(projectId)) throw new ProjectNotFoundError();
    const state = db.workspaceState.update({ selectedProjectId: projectId });
    return { selectedProjectId: state.selectedProjectId };
  }
}
