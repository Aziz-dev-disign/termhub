import { create } from 'zustand';
import type { AgentInfo, AgentType } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import type { ActionResult } from '@renderer/stores/sessions-store';

/**
 * Phase 5: agent detection results (Main is the source of truth and caches
 * them). The renderer never detects anything itself; `refresh` asks Main to
 * re-run detection. The previous list stays visible while a request runs.
 */
interface AgentsState {
  /** null until the first successful listing. */
  agents: AgentInfo[] | null;
  /** Error of the last listing request. */
  error: AppError | null;
  loading: boolean;
  /** Lists the agents; `refresh: true` re-runs detection in Main instead of using its cache. */
  load: (options?: { refresh?: boolean }) => Promise<void>;
  /** Opens the agent's official install docs (URL fixed in Main). */
  openDocs: (agentType: AgentType) => Promise<ActionResult<void>>;
}

let inFlight: Promise<void> | null = null;
let inFlightRefresh = false;

export const useAgentsStore = create<AgentsState>()((set, get) => {
  async function fetchAgents(refresh: boolean): Promise<void> {
    const api = getTermHubApi();
    if (!api) {
      set({ error: preloadMissing('agents') });
      return;
    }
    try {
      const result = await api.agents.list(refresh ? { refresh: true } : undefined);
      if (result.ok) set({ agents: result.data, error: null });
      else set({ error: toAppError('agents', result) });
    } catch (cause) {
      set({ error: fromThrown('agents', cause) });
    }
  }

  return {
    agents: null,
    error: null,
    loading: false,

    load: async (options) => {
      const refresh = options?.refresh === true;
      // Share a running request, unless a re-detection is asked while a cached listing runs.
      if (inFlight && (inFlightRefresh || !refresh)) return inFlight;
      if (inFlight) await inFlight.catch(() => undefined);
      if (inFlight) return get().load(options);
      set({ loading: true });
      inFlightRefresh = refresh;
      inFlight = (async () => {
        try {
          await fetchAgents(refresh);
        } finally {
          inFlight = null;
          inFlightRefresh = false;
          set({ loading: false });
        }
      })();
      return inFlight;
    },

    openDocs: async (agentType) => {
      const api = getTermHubApi();
      if (!api) return { ok: false, error: preloadMissing('agents') };
      try {
        const result = await api.agents.openDocs({ agentType });
        return result.ok ? { ok: true, data: undefined } : { ok: false, error: toAppError('agents', result) };
      } catch (cause) {
        return { ok: false, error: fromThrown('agents', cause) };
      }
    },
  };
});
