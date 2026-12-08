import { create } from 'zustand';
import type { IpcResult, TermHubApi, Unsubscribe, UpdateStatus } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { readDismissedVersion, writeDismissedVersion } from '@renderer/lib/update-notice';

/**
 * Post-MVP "new version available" notice. Main does the (rare) request to
 * GitHub and pushes every status change (`updates.onChanged`); the renderer
 * makes no network request. "Later" hides the notice for that version only
 * (persisted in localStorage).
 */
interface UpdatesState {
  status: UpdateStatus | null;
  /** Last failed IPC call (not a failed check: that is `status.state === 'error'`). */
  error: AppError | null;
  /** A Settings action (check now / toggle) is waiting for Main. */
  busy: boolean;
  dismissedVersion: string | null;
  noticeOpen: boolean;

  /** Loads the status and subscribes to its changes. Returns the cleanup. */
  init: () => Unsubscribe;
  checkNow: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;
  openNotice: () => void;
  closeNotice: () => void;
  /** "Later": hide the pill and the notice for the version shown. */
  dismiss: () => void;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function invoke(
  run: (api: TermHubApi) => Promise<IpcResult<UpdateStatus>>,
): Promise<{ ok: true; data: UpdateStatus } | { ok: false; error: AppError }> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing('updates') };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError('updates', result) };
  } catch (cause) {
    return { ok: false, error: fromThrown('updates', cause) };
  }
}

export const useUpdatesStore = create<UpdatesState>()((set, get) => ({
  status: null,
  error: null,
  busy: false,
  dismissedVersion: readDismissedVersion(storage()),
  noticeOpen: false,

  init: () => {
    const api = getTermHubApi();
    if (!api) {
      set({ error: preloadMissing('updates') });
      return () => undefined;
    }
    let received = false;
    const unsubscribe = api.updates.onChanged((status) => {
      received = true;
      set({ status });
    });
    void invoke((a) => a.updates.getStatus()).then((result) => {
      // A pushed status is at least as recent as this answer.
      if (received) return;
      if (result.ok) set({ status: result.data, error: null });
      else set({ error: result.error });
    });
    return unsubscribe;
  },

  checkNow: async () => {
    if (get().busy) return;
    set({ busy: true });
    const result = await invoke((api) => api.updates.checkNow());
    set(result.ok ? { status: result.data, error: null, busy: false } : { error: result.error, busy: false });
  },

  setEnabled: async (enabled) => {
    if (get().busy) return;
    set({ busy: true });
    const result = await invoke((api) => api.updates.setEnabled({ enabled }));
    set(result.ok ? { status: result.data, error: null, busy: false } : { error: result.error, busy: false });
  },

  openNotice: () => set({ noticeOpen: true }),
  closeNotice: () => set({ noticeOpen: false }),

  dismiss: () => {
    const version = get().status?.latest?.version;
    if (!version) {
      set({ noticeOpen: false });
      return;
    }
    writeDismissedVersion(storage(), version);
    set({ dismissedVersion: version, noticeOpen: false });
  },
}));
