import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { ShellHistoryListing, TermHubApi } from '@termhub/shared';

// Relative import: unit-tested with a fake API, without the `@renderer` alias.
import { getTermHubApi, PRELOAD_MISSING_MESSAGE } from '../lib/termhub-api';

/**
 * Commands recorded for the ONE shell session the History panel shows.
 * Same freshness rule as the other read-only panels: an answer is applied
 * only if it answers the latest request and the panel still shows that
 * session; a failed refresh keeps the last good listing and reports the error.
 */
export interface ShellHistoryState {
  sessionId: string | null;
  listing: ShellHistoryListing | null;
  loading: boolean;
  error: string | null;
  /** Shows `sessionId` (null: nothing). Fetches when a session is given. */
  show: (sessionId: string | null) => Promise<void>;
  refresh: () => Promise<void>;
  /** Forgets the recorded commands of the shown session (the caller confirmed). */
  clear: () => Promise<void>;
}

export function createShellHistoryStore(getApi: () => TermHubApi | null): UseBoundStore<StoreApi<ShellHistoryState>> {
  return create<ShellHistoryState>()((set, get) => {
    let seq = 0;

    async function fetchListing(sessionId: string): Promise<void> {
      const mine = ++seq;
      const api = getApi();
      if (!api || !api.shellHistory) {
        set({ error: PRELOAD_MISSING_MESSAGE, loading: false });
        return;
      }
      set({ loading: get().listing?.sessionId !== sessionId });
      try {
        const result = await api.shellHistory.list({ sessionId });
        if (mine !== seq || get().sessionId !== sessionId) return;
        if (!result.ok) set({ error: result.error.message, loading: false });
        else set({ listing: result.data, error: null, loading: false });
      } catch (err) {
        if (mine !== seq || get().sessionId !== sessionId) return;
        set({ error: err instanceof Error ? err.message : String(err), loading: false });
      }
    }

    return {
      sessionId: null,
      listing: null,
      loading: false,
      error: null,
      show: async (sessionId) => {
        if (get().sessionId === sessionId) return;
        seq += 1;
        set({ sessionId, listing: null, error: null, loading: sessionId !== null });
        if (sessionId !== null) await fetchListing(sessionId);
      },
      refresh: async () => {
        const id = get().sessionId;
        if (id !== null) await fetchListing(id);
      },
      clear: async () => {
        const id = get().sessionId;
        const api = getApi();
        if (id === null || !api?.shellHistory) return;
        const result = await api.shellHistory.clear({ sessionId: id, confirm: true });
        if (!result.ok) set({ error: result.error.message });
        await fetchListing(id);
      },
    };
  });
}

export const useShellHistoryStore = createShellHistoryStore(getTermHubApi);
