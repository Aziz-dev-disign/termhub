import type { WorkspaceSnapshot } from '@termhub/shared';
import { ProjectNotFoundError, SessionRecordNotFoundError } from './errors';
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
    const state = db.workspaceState.get();
    return {
      selectedProjectId:
        state.selectedProjectId !== null && db.projects.get(state.selectedProjectId) ? state.selectedProjectId : null,
      activeSessionId:
        state.activeSessionId !== null && db.sessions.getById(state.activeSessionId) ? state.activeSessionId : null,
    };
  }

  /** Persists the selected project (null clears the selection). */
  selectProject(projectId: string | null): WorkspaceSnapshot {
    const db = requireDatabase(this.deps.database);
    if (projectId !== null && !db.projects.get(projectId)) throw new ProjectNotFoundError();
    db.workspaceState.update({ selectedProjectId: projectId });
    return this.get();
  }

  /** Phase 4: persists the session last shown (null clears it). Restored in Phase 8. */
  selectSession(sessionId: string | null): WorkspaceSnapshot {
    const db = requireDatabase(this.deps.database);
    if (sessionId !== null && !db.sessions.getById(sessionId)) throw new SessionRecordNotFoundError();
    db.workspaceState.update({ activeSessionId: sessionId });
    return this.get();
  }
}
