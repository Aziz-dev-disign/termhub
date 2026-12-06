import type { JsonValue } from '@termhub/database';
import {
  WorkspaceLayoutSchema,
  type LayoutNode,
  type WorkspaceLayout,
  type WorkspaceSnapshot,
} from '@termhub/shared';
import { createLogger, type Logger } from '../logger';
import { InvalidRequestError, ProjectNotFoundError, SessionRecordNotFoundError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

export interface WorkspaceServiceDeps {
  database: DatabaseProvider;
  logger?: Logger;
}

/**
 * Replaces every `session` target whose record no longer exists by
 * `{ kind: 'empty' }` (pure: returns a new layout, never mutates its input).
 * Ids, tree shape, ratios and active tab/pane are kept, so the result still
 * satisfies every `WorkspaceLayoutSchema` invariant (an empty target has no
 * dedup key). `unlinked` targets are left untouched: their liveness is a tmux
 * question the renderer answers from the session listing.
 */
export function pruneDanglingSessions(
  layout: WorkspaceLayout,
  sessionExists: (sessionId: string) => boolean,
): WorkspaceLayout {
  const prune = (node: LayoutNode): LayoutNode => {
    if (node.type === 'split') return { ...node, first: prune(node.first), second: prune(node.second) };
    if (node.target.kind === 'session' && !sessionExists(node.target.sessionId)) {
      return { ...node, target: { kind: 'empty' } };
    }
    return { ...node, target: { ...node.target } };
  };
  return { ...layout, tabs: layout.tabs.map((tab) => ({ ...tab, root: prune(tab.root) })) };
}

/** Persisted workspace selection and layout (singleton `workspace_state` row). */
export class WorkspaceService {
  private readonly log: Logger;

  constructor(private readonly deps: WorkspaceServiceDeps) {
    this.log = deps.logger ?? createLogger('workspace');
  }

  /**
   * The persisted selection. Deleting a project clears it through the FK
   * (ON DELETE SET NULL); a dangling id is still reported as null here
   * (read-only: the row is not rewritten).
   */
  get(): WorkspaceSnapshot {
    const db = requireDatabase(this.deps.database);
    const state = db.workspaceState.get();
    const sessionExists = (id: string): boolean => db.sessions.getById(id) !== null;
    return {
      selectedProjectId:
        state.selectedProjectId !== null && db.projects.get(state.selectedProjectId) ? state.selectedProjectId : null,
      activeSessionId: state.activeSessionId !== null && sessionExists(state.activeSessionId) ? state.activeSessionId : null,
      layout: state.layoutConfigUnreadable ? this.unreadableLayout() : this.readLayout(state.layoutConfig, sessionExists),
    };
  }

  /** Persists the selected project (null clears the selection). */
  selectProject(projectId: string | null): WorkspaceSnapshot {
    const db = requireDatabase(this.deps.database);
    if (projectId !== null && !db.projects.get(projectId)) throw new ProjectNotFoundError();
    db.workspaceState.update({ selectedProjectId: projectId });
    return this.get();
  }

  /** Phase 4: persists the session last shown (null clears it). Phase 6: the active pane's session. */
  selectSession(sessionId: string | null): WorkspaceSnapshot {
    const db = requireDatabase(this.deps.database);
    if (sessionId !== null && !db.sessions.getById(sessionId)) throw new SessionRecordNotFoundError();
    db.workspaceState.update({ activeSessionId: sessionId });
    return this.get();
  }

  /**
   * Phase 6: persists the tabs/split layout. Re-validated here (defence in
   * depth: the IPC layer already parsed it) so an invalid layout is never
   * stored. Session ids are not checked against the records: a session
   * deleted meanwhile simply shows as an empty pane on the next `get()`.
   */
  saveLayout(layout: WorkspaceLayout): void {
    const db = requireDatabase(this.deps.database);
    const parsed = WorkspaceLayoutSchema.safeParse(layout);
    if (!parsed.success) throw new InvalidRequestError('Invalid workspace layout');
    // Plain JSON copy (the parsed object only holds JSON-compatible values).
    const layoutConfig: JsonValue = JSON.parse(JSON.stringify(parsed.data)) as JsonValue;
    db.workspaceState.update({ layoutConfig });
  }

  /** Stored text is not JSON at all: ignored like an invalid layout (content never logged). */
  private unreadableLayout(): null {
    this.log.warn('ignoring unreadable stored workspace layout (not JSON)');
    return null;
  }

  /** Stored JSON -> layout, or null (never saved / no longer valid: ignored, not repaired). */
  private readLayout(stored: JsonValue | null, sessionExists: (id: string) => boolean): WorkspaceLayout | null {
    if (stored === null) return null;
    const parsed = WorkspaceLayoutSchema.safeParse(stored);
    if (!parsed.success) {
      // Never log the stored content (session ids, tmux names): only the fact.
      this.log.warn('ignoring invalid stored workspace layout', { issues: parsed.error.issues.length });
      return null;
    }
    return pruneDanglingSessions(parsed.data, sessionExists);
  }
}
