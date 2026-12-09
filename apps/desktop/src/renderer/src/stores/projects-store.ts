import { create } from 'zustand';
import type {
  CreateProjectRequest,
  DeleteProjectResult,
  IpcResult,
  Project,
  TermHubApi,
  UpdateProjectRequest,
} from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { useGeneralStore } from '@renderer/stores/general-store';
import { useUiStore } from '@renderer/stores/ui-store';

/**
 * Projects (Phase 2). Their sessions live in the sessions store (Phase 4).
 * The SQLite database in Main is the source of truth:
 * nothing is cached across launches here, and the list is re-fetched after
 * every mutation because availability and session counts are computed by
 * Main at list time.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

/** Which project dialog is open (one at a time). */
export type ProjectDialogState =
  | { kind: 'create'; path: string }
  | { kind: 'edit'; projectId: string }
  | { kind: 'delete'; projectId: string };

interface ProjectsState {
  projects: Project[];
  /** True while the list request is in flight. */
  loading: boolean;
  /** True once the list has been fetched successfully at least once. */
  loaded: boolean;
  /** Error of the last list request (e.g. DATABASE_UNAVAILABLE). */
  error: AppError | null;
  /** Error of the last action without its own UI (favorite, select, pick folder). */
  actionError: AppError | null;
  selectedProjectId: string | null;
  /** Sidebar search text (client-side filter on name or path). */
  query: string;
  dialog: ProjectDialogState | null;

  /**
   * Loads the list and restores the persisted selection. At startup the
   * selection is only restored when Settings > General > Restore workspace
   * on startup is on (off: no project selected, the saved one is kept).
   * `explicit`: the dev data import, which always restores what it imported.
   */
  init: (options?: { explicit?: boolean }) => Promise<void>;
  load: () => Promise<void>;
  create: (req: CreateProjectRequest) => Promise<ActionResult<Project>>;
  update: (req: UpdateProjectRequest) => Promise<ActionResult<Project>>;
  toggleFavorite: (projectId: string) => Promise<void>;
  relocate: (projectId: string, path: string) => Promise<ActionResult<Project>>;
  /** Native folder picker, then relocate. `null` = done or canceled. */
  locateWithPicker: (projectId: string) => Promise<AppError | null>;
  remove: (projectId: string, confirmDeleteSessionMetadata: boolean) => Promise<ActionResult<DeleteProjectResult>>;
  /** Persists the selection in Main (workspace state). */
  select: (projectId: string | null) => Promise<void>;
  setQuery: (query: string) => void;
  /** Cmd+Shift+N / "+" button: native folder picker, then the create dialog. */
  startCreate: () => Promise<void>;
  openDialog: (dialog: ProjectDialogState) => void;
  closeDialog: () => void;
  clearActionError: () => void;
}

/** Runs an IPC call and normalizes every failure mode into an AppError. */
async function call<T>(
  run: (api: TermHubApi) => Promise<IpcResult<T>>,
): Promise<ActionResult<T>> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing('projects') };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError('projects', result) };
  } catch (cause) {
    return { ok: false, error: fromThrown('projects', cause) };
  }
}

/** Only one folder picker at a time (the native sheet is modal anyway). */
let pickerOpen = false;

async function pickDirectory(): Promise<ActionResult<string | null>> {
  if (pickerOpen) return { ok: true, data: null };
  pickerOpen = true;
  try {
    const result = await call((api) => api.projects.pickDirectory());
    if (!result.ok) return result;
    return { ok: true, data: result.data.canceled ? null : result.data.path };
  } finally {
    pickerOpen = false;
  }
}

export const useProjectsStore = create<ProjectsState>()((set, get) => ({
  projects: [],
  loading: false,
  loaded: false,
  error: null,
  actionError: null,
  selectedProjectId: null,
  query: '',
  dialog: null,

  init: async (options) => {
    const [, snapshot, preferences] = await Promise.all([
      get().load(),
      call((api) => api.workspace.get()),
      useGeneralStore.getState().ensureLoaded(),
    ]);
    if (!options?.explicit && !preferences.restoreWorkspace) return;
    if (!snapshot.ok) {
      // The list error (same database) is already shown; do not duplicate it.
      if (get().error === null) set({ actionError: snapshot.error });
      return;
    }
    const { selectedProjectId } = snapshot.data;
    if (selectedProjectId === null) return;
    if (!get().projects.some((p) => p.id === selectedProjectId)) return;
    set({ selectedProjectId });
    // Phase 8: when a workspace is restored (saved tabs, or the Phase 4 last
    // active session that opens a tab), stay on the Workspace so the restored
    // terminals are visible. Otherwise restore the project view, unless the
    // user already moved elsewhere.
    const restoresWorkspace = (snapshot.data.layout?.tabs.length ?? 0) > 0 || snapshot.data.activeSessionId !== null;
    if (restoresWorkspace) return;
    const ui = useUiStore.getState();
    if (ui.view === 'workspace') ui.navigate('project');
  },

  load: async () => {
    set({ loading: true });
    const result = await call((api) => api.projects.list());
    if (result.ok) {
      const projects = result.data;
      const { selectedProjectId } = get();
      const selectionGone =
        selectedProjectId !== null && !projects.some((p) => p.id === selectedProjectId);
      set({
        projects,
        loaded: true,
        error: null,
        loading: false,
        ...(selectionGone ? { selectedProjectId: null } : {}),
      });
    } else {
      set({ error: result.error, loading: false });
    }
  },

  create: async (req) => {
    const result = await call((api) => api.projects.create(req));
    if (result.ok) {
      await get().load();
      await get().select(result.data.id);
      useUiStore.getState().navigate('project');
    }
    return result;
  },

  update: async (req) => {
    const result = await call((api) => api.projects.update(req));
    if (result.ok) await get().load();
    return result;
  },

  toggleFavorite: async (projectId) => {
    const project = get().projects.find((p) => p.id === projectId);
    if (!project) return;
    const result = await get().update({ id: projectId, isFavorite: !project.isFavorite });
    set({ actionError: result.ok ? null : result.error });
  },

  relocate: async (projectId, path) => {
    const result = await call((api) => api.projects.relocate({ id: projectId, path }));
    if (result.ok) {
      await get().load();
    }
    return result;
  },

  locateWithPicker: async (projectId) => {
    const picked = await pickDirectory();
    if (!picked.ok) return picked.error;
    if (picked.data === null) return null;
    const result = await get().relocate(projectId, picked.data);
    return result.ok ? null : result.error;
  },

  remove: async (projectId, confirmDeleteSessionMetadata) => {
    const result = await call((api) =>
      api.projects.delete({
        id: projectId,
        // Only reached from DeleteProjectDialog, after the user confirmed (Main enforces it).
        confirm: true,
        ...(confirmDeleteSessionMetadata ? { confirmDeleteSessionMetadata: true } : {}),
      }),
    );
    if (result.ok) {
      if (get().selectedProjectId === projectId) {
        await get().select(null);
        const ui = useUiStore.getState();
        if (ui.view === 'project') ui.navigate('workspace');
      }
      await get().load();
    } else {
      // Counts may be stale (e.g. PROJECT_HAS_SESSIONS): refresh them.
      void get().load();
    }
    return result;
  },

  select: async (projectId) => {
    set({ selectedProjectId: projectId });
    const result = await call((api) => api.workspace.selectProject({ projectId }));
    set({ actionError: result.ok ? null : result.error });
  },

  setQuery: (query) => set({ query }),

  startCreate: async () => {
    if (get().dialog !== null) return;
    const picked = await pickDirectory();
    if (!picked.ok) {
      set({ actionError: picked.error });
      return;
    }
    if (picked.data === null) return;
    set({ actionError: null, dialog: { kind: 'create', path: picked.data } });
  },

  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  clearActionError: () => set({ actionError: null }),
}));

/** The selected project object, if it still exists. */
export function useSelectedProject(): Project | null {
  return useProjectsStore(
    (s) => s.projects.find((p) => p.id === s.selectedProjectId) ?? null,
  );
}
