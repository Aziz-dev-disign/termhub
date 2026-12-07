import { create } from 'zustand';
import type { IpcResult, TermHubApi, UnreadableRecord, Unsubscribe } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { deleteRequest } from '@renderer/lib/unreadable-records';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';

/**
 * Phase 8 (review fix) — unreadable rows (sessions AND projects) that are
 * hidden from every listing but still hold a tmux session name or a folder.
 * They are listed on startup and after every `sessions:changed`, and can be
 * deleted one by one after an explicit confirmation (metadata only: Main
 * never kills tmux nor touches the filesystem for this).
 */

type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface UnreadableRecordsState {
  /** null until a listing succeeded (the sidebar then falls back to the sessions listing count). */
  records: UnreadableRecord[] | null;
  /** Error of the last listing request. */
  error: AppError | null;
  loading: boolean;
  dialogOpen: boolean;
  /** Record whose deletion is being confirmed. */
  confirmTarget: UnreadableRecord | null;
  deleting: boolean;
  deleteError: AppError | null;

  /** Loads now, then on `sessions:changed` and when the sessions listing count changes. Returns the cleanup. */
  init: () => Unsubscribe;
  load: () => Promise<void>;
  openDialog: () => void;
  closeDialog: () => void;
  askDelete: (record: UnreadableRecord) => void;
  cancelDelete: () => void;
  /** Runs the confirmed deletion of `confirmTarget`, then refreshes sessions, projects and this list. */
  confirmDelete: () => Promise<void>;
}

async function call<T>(run: (api: TermHubApi) => Promise<IpcResult<T>>): Promise<Result<T>> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing('system') };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError('system', result) };
  } catch (cause) {
    return { ok: false, error: fromThrown('system', cause) };
  }
}

let inFlight: Promise<void> | null = null;
let reloadRequested = false;

export const useUnreadableRecordsStore = create<UnreadableRecordsState>()((set, get) => {
  async function fetchList(): Promise<void> {
    const result = await call((api) => api.records.listUnreadable());
    if (result.ok) set({ records: result.data, error: null });
    // Keep the last known list: the sidebar count must not drop to a misleading 0.
    else set({ error: result.error });
  }

  return {
    records: null,
    error: null,
    loading: false,
    dialogOpen: false,
    confirmTarget: null,
    deleting: false,
    deleteError: null,

    init: () => {
      const api = getTermHubApi();
      if (!api) return () => {};
      const load = (): void => void get().load();
      const unsubscribeChanged = api.sessions.onChanged(load);
      // The periodic / focus re-list of sessions may reveal a different count.
      let lastCount = useSessionsStore.getState().unreadableRecords;
      const unsubscribeSessions = useSessionsStore.subscribe((s) => {
        if (s.unreadableRecords === lastCount) return;
        lastCount = s.unreadableRecords;
        load();
      });
      load();
      return () => {
        unsubscribeChanged();
        unsubscribeSessions();
      };
    },

    load: () => {
      if (inFlight) {
        reloadRequested = true;
        return inFlight;
      }
      set({ loading: true });
      inFlight = (async () => {
        try {
          do {
            reloadRequested = false;
            await fetchList();
          } while (reloadRequested);
        } finally {
          inFlight = null;
          set({ loading: false });
        }
      })();
      return inFlight;
    },

    openDialog: () => {
      set({ dialogOpen: true });
      void get().load();
    },
    closeDialog: () => {
      if (get().deleting) return;
      set({ dialogOpen: false, confirmTarget: null, deleteError: null });
    },

    askDelete: (record) => {
      if (get().deleting) return;
      set({ confirmTarget: record, deleteError: null });
    },
    cancelDelete: () => {
      if (get().deleting) return;
      set({ confirmTarget: null, deleteError: null });
    },

    confirmDelete: async () => {
      const target = get().confirmTarget;
      if (!target || get().deleting) return;
      set({ deleting: true, deleteError: null });
      const result = await call((api) => api.records.deleteUnreadable(deleteRequest(target)));
      set({ deleting: false, ...(result.ok ? { confirmTarget: null } : { deleteError: result.error }) });
      // Refresh in every case: on failure the record may be readable again or gone.
      await Promise.all([
        get().load(),
        useSessionsStore.getState().load(),
        useProjectsStore.getState().load(),
      ]);
    },
  };
});
