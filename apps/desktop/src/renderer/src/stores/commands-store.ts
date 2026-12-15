import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { CatalogAgent, CommandAgent, CommandCategory, CommandKind, CommandsListing, TermHubApi } from '@termhub/shared';

// Relative imports: this store is unit-tested (with a fake API) without the `@renderer` alias.
import type { AvailabilityValue, EffectValue } from '../lib/commands-filter';
import { getTermHubApi, PRELOAD_MISSING_MESSAGE } from '../lib/termhub-api';

/**
 * Agents › Commands (Agent Intelligence phase 3, READ-ONLY Agent Command Center).
 *
 * Per agent served by Main (Claude Code, Codex): the latest resolved catalog,
 * its status and the last error. TermHub's own actions are built in the
 * Renderer (lib/termhub-actions.ts) and need no request. The API only LISTS:
 * nothing here can run, insert or open a command.
 *
 * Freshness rules (never show stale data as current):
 * - each request of an agent gets a token; an answer is applied only if it is
 *   still the latest request of that agent (an older answer arriving late, or
 *   after a Refresh, is dropped);
 * - a plain list while one is in flight for the same agent reuses it; a
 *   Refresh always sends a new request (re-running the detection);
 * - a failed request keeps the last good listing, sets `status: 'error'` and
 *   `lastError` (with its time): the view marks the data as not current;
 * - the selection is kept by entry id across listings; if the entry is gone,
 *   nothing is selected and `selectionGone` is set.
 */

export type CommandsStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface CommandsFetchError {
  code: string;
  message: string;
  /** Epoch ms of the failure. */
  at: number;
}

export interface AgentCommands {
  data: CommandsListing | null;
  status: CommandsStatus;
  lastError: CommandsFetchError | null;
}

export const EMPTY_AGENT_COMMANDS: AgentCommands = { data: null, status: 'idle', lastError: null };

/** Filter chips of one agent's catalog (the search query is shared by every agent). */
export interface CommandsFilterState {
  kinds: CommandKind[];
  categories: CommandCategory[];
  availabilities: AvailabilityValue[];
  effects: EffectValue[];
  hideUnavailable: boolean;
}

export const EMPTY_COMMANDS_FILTER: CommandsFilterState = {
  kinds: [],
  categories: [],
  availabilities: [],
  effects: [],
  hideUnavailable: false,
};

function perAgent<T>(value: T): Record<CatalogAgent, T> {
  return { 'claude-code': value, codex: value, termhub: value };
}

export interface CommandsState {
  /** Catalog shown (Claude Code by default). */
  agent: CatalogAgent;
  listings: Record<CommandAgent, AgentCommands>;
  /** Selected entry id, per catalog. */
  selected: Record<CatalogAgent, string | null>;
  /** The previously selected entry is no longer listed (cleared by the next selection). */
  selectionGone: Record<CatalogAgent, boolean>;
  query: string;
  filters: Record<CatalogAgent, CommandsFilterState>;
  sourcesOpen: boolean;
  /** Incremented to ask the view to focus its search field (⌘F / Find menu). */
  searchFocusRequest: number;

  setAgent: (agent: CatalogAgent) => void;
  /** Lists one agent's catalog; `refresh` re-runs the installed-version detection in Main. */
  list: (agent: CommandAgent, opts?: { refresh?: boolean }) => Promise<void>;
  select: (agent: CatalogAgent, id: string | null) => void;
  /** Drops the selection of a catalog that no longer lists it (TermHub actions are computed in the view). */
  reconcileSelection: (agent: CatalogAgent, ids: ReadonlySet<string>) => void;
  dismissSelectionGone: (agent: CatalogAgent) => void;
  setQuery: (query: string) => void;
  toggleKind: (agent: CatalogAgent, kind: CommandKind) => void;
  toggleCategory: (agent: CatalogAgent, category: CommandCategory) => void;
  toggleAvailability: (agent: CatalogAgent, availability: AvailabilityValue) => void;
  toggleEffect: (agent: CatalogAgent, effect: EffectValue) => void;
  toggleHideUnavailable: (agent: CatalogAgent) => void;
  /** Clears the search and the chips of `agent`. */
  clearFilters: (agent: CatalogAgent) => void;
  toggleSources: () => void;
  requestSearchFocus: () => void;
}

export interface CommandsStoreDeps {
  getApi: () => TermHubApi | null;
  now: () => number;
}

type ApiResult<T> = { ok: true; data: T } | { ok: false; error: CommandsFetchError };

function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function createCommandsStore(deps: CommandsStoreDeps): UseBoundStore<StoreApi<CommandsState>> {
  return create<CommandsState>()((set, get) => {
    /** Latest request per agent: older answers are dropped. */
    const tokens = new Map<CommandAgent, number>();
    /** Plain (non-refresh) request in flight per agent, reused by plain requests. */
    const inFlight = new Map<CommandAgent, Promise<void>>();

    async function call(agent: CommandAgent, refresh: boolean): Promise<ApiResult<CommandsListing>> {
      const api = deps.getApi();
      // `commands` may be absent at runtime if the preload is older than the renderer.
      if (!api || !api.commands) return { ok: false, error: { code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE, at: deps.now() } };
      try {
        const result = await api.commands.list(refresh ? { agent, refresh: true } : { agent });
        return result.ok
          ? { ok: true, data: result.data }
          : { ok: false, error: { code: result.error.code, message: result.error.message, at: deps.now() } };
      } catch (cause) {
        return { ok: false, error: { code: 'IPC_FAILURE', message: cause instanceof Error ? cause.message : String(cause), at: deps.now() } };
      }
    }

    function patchListing(agent: CommandAgent, change: Partial<AgentCommands>): void {
      set((s) => ({ listings: { ...s.listings, [agent]: { ...s.listings[agent], ...change } } }));
    }

    function reconcile(agent: CatalogAgent, ids: ReadonlySet<string>): void {
      const selected = get().selected[agent];
      if (selected === null || ids.has(selected)) return;
      set((s) => ({ selected: { ...s.selected, [agent]: null }, selectionGone: { ...s.selectionGone, [agent]: true } }));
    }

    async function run(agent: CommandAgent, refresh: boolean): Promise<void> {
      const token = (tokens.get(agent) ?? 0) + 1;
      tokens.set(agent, token);
      patchListing(agent, { status: 'loading' });
      const result = await call(agent, refresh);
      if (tokens.get(agent) !== token) return; // superseded by a later request
      if (!result.ok) {
        patchListing(agent, { status: 'error', lastError: result.error });
        return;
      }
      if (result.data.agent !== agent) {
        patchListing(agent, {
          status: 'error',
          lastError: { code: 'INTERNAL_ERROR', message: 'The catalog received is not the one requested.', at: deps.now() },
        });
        return;
      }
      patchListing(agent, { data: result.data, status: 'ready', lastError: null });
      reconcile(agent, new Set(result.data.entries.map((entry) => entry.id)));
    }

    return {
      agent: 'claude-code',
      listings: { 'claude-code': EMPTY_AGENT_COMMANDS, codex: EMPTY_AGENT_COMMANDS },
      selected: perAgent<string | null>(null),
      selectionGone: perAgent(false),
      query: '',
      filters: perAgent(EMPTY_COMMANDS_FILTER),
      sourcesOpen: false,
      searchFocusRequest: 0,

      setAgent: (agent) => set({ agent }),

      list: (agent, opts) => {
        const refresh = opts?.refresh ?? false;
        if (!refresh) {
          const running = inFlight.get(agent);
          if (running) return running;
        }
        const promise = run(agent, refresh).finally(() => {
          if (inFlight.get(agent) === promise) inFlight.delete(agent);
        });
        inFlight.set(agent, promise);
        return promise;
      },

      select: (agent, id) =>
        set((s) => ({ selected: { ...s.selected, [agent]: id }, selectionGone: { ...s.selectionGone, [agent]: false } })),

      reconcileSelection: reconcile,

      dismissSelectionGone: (agent) => set((s) => ({ selectionGone: { ...s.selectionGone, [agent]: false } })),

      setQuery: (query) => set({ query }),

      toggleKind: (agent, kind) => updateFilter(agent, (f) => ({ ...f, kinds: toggled(f.kinds, kind) })),
      toggleCategory: (agent, category) => updateFilter(agent, (f) => ({ ...f, categories: toggled(f.categories, category) })),
      toggleAvailability: (agent, availability) =>
        updateFilter(agent, (f) => ({ ...f, availabilities: toggled(f.availabilities, availability) })),
      toggleEffect: (agent, effect) => updateFilter(agent, (f) => ({ ...f, effects: toggled(f.effects, effect) })),
      toggleHideUnavailable: (agent) => updateFilter(agent, (f) => ({ ...f, hideUnavailable: !f.hideUnavailable })),
      clearFilters: (agent) => set((s) => ({ query: '', filters: { ...s.filters, [agent]: EMPTY_COMMANDS_FILTER } })),
      toggleSources: () => set((s) => ({ sourcesOpen: !s.sourcesOpen })),
      requestSearchFocus: () => set((s) => ({ searchFocusRequest: s.searchFocusRequest + 1 })),
    };

    function updateFilter(agent: CatalogAgent, change: (filter: CommandsFilterState) => CommandsFilterState): void {
      set((s) => ({ filters: { ...s.filters, [agent]: change(s.filters[agent]) } }));
    }
  });
}

export const useCommandsStore = createCommandsStore({ getApi: getTermHubApi, now: () => Date.now() });
