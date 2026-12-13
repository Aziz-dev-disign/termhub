import { useEffect } from 'react';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { SkillAgent, SkillContent, SkillEntry, SkillScope, SkillsReady, TermHubApi } from '@termhub/shared';

// Relative imports: this store is unit-tested (with a fake API) without the `@renderer` alias.
import { createKeyedRunner } from '../lib/keyed-runner';
import { scopeKeyOf } from '../lib/skills-display';
import { findSkill, type ChangeFilter, type SkillKey, type StateClass } from '../lib/skills-filter';
import { getTermHubApi, PRELOAD_MISSING_MESSAGE } from '../lib/termhub-api';

/**
 * Skills Explorer (Agent Intelligence phase 2, READ-ONLY).
 *
 * Per scope (a project id = global + that project's locations, or `global`):
 * the latest listing Main produced, its status and the selected skill with
 * its content. The API only lists, reads, reveals in Finder and toggles
 * Main's watch of the locations: nothing here can change a file.
 *
 * Freshness rules (never show stale data as current):
 * - a failed listing keeps the last good one but sets `status: 'error'` and
 *   `lastError` (with its time); the view marks the data as not current;
 * - the selection is kept by KEY (agent | format | path) across listings and
 *   remapped to the new entry id; if its fingerprint changed, the previous
 *   content stays only as outdated (detail `loading`) while it is re-read; if
 *   the entry disappeared, nothing is selected and `selectionGone` is set;
 * - a read answer is accepted only for the request in flight (token) and
 *   for the (scanId, entryId, fingerprint) it was asked for; a `stale`
 *   answer lists again (forced) and retries once;
 * - read results are cached by (scanId, entryId, fingerprint).
 */

export type SkillsStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface SkillsFetchError {
  code: string;
  message: string;
  /** Epoch ms of the failure. */
  at: number;
}

export interface SkillDetail {
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Key the content (or the request in flight) belongs to. */
  key: SkillKey | null;
  /** Fingerprint of the entry requested / described. */
  fingerprint: string | null;
  /**
   * Last content received for `key`. While `status` is `loading` it is the
   * PREVIOUS version (shown greyed as outdated), never presented as current.
   */
  content: SkillContent | null;
  /** IPC failure, or `STALE_RETRY` when the file kept changing during the retry. */
  error: SkillsFetchError | null;
}

export interface ScopeSkills {
  data: SkillsReady | null;
  status: SkillsStatus;
  lastError: SkillsFetchError | null;
  /** Epoch ms of the last successful listing (null: never). */
  lastSuccessAt: number | null;
  selected: SkillKey | null;
  /** The previously selected skill is no longer listed (cleared by the next selection). */
  selectionGone: boolean;
  detail: SkillDetail;
}

export const EMPTY_DETAIL: SkillDetail = { status: 'idle', key: null, fingerprint: null, content: null, error: null };

export const EMPTY_SCOPE_SKILLS: ScopeSkills = {
  data: null,
  status: 'idle',
  lastError: null,
  lastSuccessAt: null,
  selected: null,
  selectionGone: false,
  detail: EMPTY_DETAIL,
};

/** B8: "Global + selected project" (default with a project) or "Global only". */
export type ScopeChoice = 'project' | 'global';
export type ContentMode = 'rendered' | 'source';

/** Error code of a listing Main answered with `state: 'error'`. */
export const SCAN_FAILED = 'SCAN_FAILED';

export interface SkillsState {
  scopes: Record<string, ScopeSkills>;
  scopeChoice: ScopeChoice;
  /** View filters (kept while the app runs, shared by every scope). */
  query: string;
  agents: SkillAgent[];
  scopeFilter: SkillScope[];
  states: StateClass[];
  changes: ChangeFilter[];
  duplicates: boolean;
  contentMode: ContentMode;
  locationsOpen: boolean;
  /** Incremented to ask the view to focus its search field (⌘F / Find menu). */
  searchFocusRequest: number;

  list: (projectId: string | null, opts?: { force?: boolean }) => Promise<void>;
  select: (projectId: string | null, key: SkillKey | null) => void;
  /** Re-reads the selected skill (Retry button). */
  reloadDetail: (projectId: string | null) => void;
  dismissSelectionGone: (projectId: string | null) => void;
  /** Shows the skill file in Finder; resolves with the error to show inline, or null. */
  reveal: (projectId: string | null, key: SkillKey) => Promise<SkillsFetchError | null>;
  /**
   * The view is visible on this scope: Main watches its locations, and an
   * invalidation re-lists THIS scope. Returns the cleanup (watch inactive,
   * listener removed).
   */
  watch: (projectId: string | null) => () => void;
  setScopeChoice: (choice: ScopeChoice) => void;
  setQuery: (query: string) => void;
  toggleAgent: (agent: SkillAgent) => void;
  toggleScope: (scope: SkillScope) => void;
  toggleState: (state: StateClass) => void;
  toggleChange: (change: ChangeFilter) => void;
  toggleDuplicates: () => void;
  clearFilters: () => void;
  setContentMode: (mode: ContentMode) => void;
  toggleLocations: () => void;
  requestSearchFocus: () => void;
}

export interface SkillsStoreDeps {
  getApi: () => TermHubApi | null;
  now: () => number;
}

type ApiResult<T> = { ok: true; data: T } | { ok: false; error: SkillsFetchError };

/** Read results kept per (scanId, entryId, fingerprint). */
const CONTENT_CACHE_SIZE = 16;

function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function createSkillsStore(deps: SkillsStoreDeps): UseBoundStore<StoreApi<SkillsState>> {
  return create<SkillsState>()((set, get) => {
    const runner = createKeyedRunner();
    /** Latest read request per scope: older answers are dropped. */
    const readTokens = new Map<string, number>();
    const cache = new Map<string, SkillContent>();

    async function call<T>(
      run: (skills: TermHubApi['skills']) => Promise<{ ok: true; data: T } | { ok: false; error: { code: string; message: string } }>,
    ): Promise<ApiResult<T>> {
      const api = deps.getApi();
      // `skills` may be absent at runtime if the preload is older than the renderer.
      if (!api || !api.skills) return { ok: false, error: { code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE, at: deps.now() } };
      try {
        const result = await run(api.skills);
        return result.ok
          ? { ok: true, data: result.data }
          : { ok: false, error: { code: result.error.code, message: result.error.message, at: deps.now() } };
      } catch (cause) {
        return {
          ok: false,
          error: { code: 'IPC_FAILURE', message: cause instanceof Error ? cause.message : String(cause), at: deps.now() },
        };
      }
    }

    function current(sk: string): ScopeSkills {
      return get().scopes[sk] ?? EMPTY_SCOPE_SKILLS;
    }

    function patch(sk: string, change: Partial<ScopeSkills>): void {
      set((s) => ({ scopes: { ...s.scopes, [sk]: { ...(s.scopes[sk] ?? EMPTY_SCOPE_SKILLS), ...change } } }));
    }

    function nextToken(sk: string): number {
      const token = (readTokens.get(sk) ?? 0) + 1;
      readTokens.set(sk, token);
      return token;
    }

    function cacheKey(scanId: string, entry: Pick<SkillEntry, 'id' | 'fingerprint'>): string {
      return `${scanId}|${entry.id}|${entry.fingerprint}`;
    }

    function remember(key: string, content: SkillContent): void {
      cache.delete(key);
      cache.set(key, content);
      while (cache.size > CONTENT_CACHE_SIZE) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    }

    /** Fingerprint of the detail still usable for `key` (null: none / failed). */
    function usableFingerprint(detail: SkillDetail, key: SkillKey | null): string | null {
      if (key === null || detail.key !== key || detail.status === 'error' || detail.status === 'idle') return null;
      return detail.fingerprint;
    }

    async function runList(projectId: string | null, force: boolean, reconcile: boolean): Promise<void> {
      const sk = scopeKeyOf(projectId);
      patch(sk, { status: 'loading' });
      const result = await call((skills) => skills.list(force ? { projectId, force: true } : { projectId }));
      if (!result.ok) {
        patch(sk, { status: 'error', lastError: result.error });
        return;
      }
      const listing = result.data;
      if (listing.state === 'error') {
        // The last good listing (if any) is kept, flagged as not current.
        patch(sk, { status: 'error', lastError: { code: SCAN_FAILED, message: listing.message, at: listing.checkedAt } });
        return;
      }
      const prev = current(sk);
      const change: Partial<ScopeSkills> = { data: listing, status: 'ready', lastError: null, lastSuccessAt: deps.now() };
      let refetch = false;
      if (prev.selected !== null) {
        const entry = findSkill(listing.entries, prev.selected);
        if (!entry) {
          nextToken(sk); // drops any read answer in flight
          change.selected = null;
          change.selectionGone = true;
          change.detail = EMPTY_DETAIL;
        } else if (usableFingerprint(prev.detail, prev.selected) !== entry.fingerprint) {
          refetch = true;
        }
      }
      patch(sk, change);
      if (refetch && reconcile) void loadDetail(projectId, 0);
    }

    function list(projectId: string | null, force: boolean, reconcile: boolean): Promise<void> {
      return runner.request(scopeKeyOf(projectId), force, (f) => runList(projectId, f, reconcile));
    }

    async function loadDetail(projectId: string | null, attempt: 0 | 1): Promise<void> {
      const sk = scopeKeyOf(projectId);
      const token = nextToken(sk);
      const state = current(sk);
      const data = state.data;
      const key = state.selected;
      const entry = data ? findSkill(data.entries, key) : null;
      if (!data || key === null || !entry) {
        patch(sk, { detail: EMPTY_DETAIL });
        return;
      }
      const scanId = data.scanId;
      const cached = cache.get(cacheKey(scanId, entry));
      if (cached) {
        patch(sk, { detail: { status: 'ready', key, fingerprint: entry.fingerprint, content: cached, error: null } });
        return;
      }
      patch(sk, {
        detail: {
          status: 'loading',
          key,
          fingerprint: entry.fingerprint,
          // The previous content of the SAME skill stays visible, as outdated, until the new one arrives.
          content: state.detail.key === key ? state.detail.content : null,
          error: null,
        },
      });
      const result = await call((skills) => skills.read({ scanId, entryId: entry.id }));
      if (readTokens.get(sk) !== token) return; // superseded (another selection, or the entry disappeared)
      const fail = (error: SkillsFetchError): void => patch(sk, { detail: { ...current(sk).detail, status: 'error', error } });
      const retryAfterList = async (): Promise<void> => {
        await list(projectId, true, false);
        if (readTokens.get(sk) !== token) return;
        void loadDetail(projectId, 1);
      };
      if (!result.ok) {
        if (result.error.code === 'STALE_SCAN' && attempt === 0) return retryAfterList();
        fail(result.error);
        return;
      }
      const content = result.data;
      if (content.scanId !== scanId || content.entryId !== entry.id) {
        fail({ code: 'INTERNAL_ERROR', message: 'The content received does not match the selected skill.', at: deps.now() });
        return;
      }
      if (content.kind === 'stale' || content.fingerprint !== entry.fingerprint) {
        if (attempt === 1) {
          fail({ code: 'STALE_RETRY', message: 'The file kept changing while it was read.', at: deps.now() });
          return;
        }
        return retryAfterList();
      }
      if (content.kind !== 'error') remember(cacheKey(scanId, entry), content);
      patch(sk, { detail: { status: 'ready', key, fingerprint: entry.fingerprint, content, error: null } });
    }

    return {
      scopes: {},
      scopeChoice: 'project',
      query: '',
      agents: [],
      scopeFilter: [],
      states: [],
      changes: [],
      duplicates: false,
      contentMode: 'rendered',
      locationsOpen: false,
      searchFocusRequest: 0,

      list: (projectId, opts) => list(projectId, opts?.force ?? false, true),

      select: (projectId, key) => {
        const sk = scopeKeyOf(projectId);
        const state = current(sk);
        if (key === null) {
          nextToken(sk);
          patch(sk, { selected: null, selectionGone: false, detail: EMPTY_DETAIL });
          return;
        }
        if (state.selected === key && state.detail.key === key && state.detail.status !== 'error' && state.detail.status !== 'idle') {
          if (state.selectionGone) patch(sk, { selectionGone: false });
          return;
        }
        patch(sk, { selected: key, selectionGone: false });
        void loadDetail(projectId, 0);
      },

      reloadDetail: (projectId) => {
        if (current(scopeKeyOf(projectId)).selected !== null) void loadDetail(projectId, 0);
      },

      dismissSelectionGone: (projectId) => patch(scopeKeyOf(projectId), { selectionGone: false }),

      reveal: async (projectId, key) => {
        const data = current(scopeKeyOf(projectId)).data;
        const entry = data ? findSkill(data.entries, key) : null;
        if (!data || !entry) return { code: 'STALE_SCAN', message: 'The skill is no longer in the list.', at: deps.now() };
        const result = await call((skills) => skills.reveal({ scanId: data.scanId, entryId: entry.id }));
        if (result.ok) return null;
        if (result.error.code === 'STALE_SCAN') void get().list(projectId, { force: true });
        return result.error;
      },

      watch: (projectId) => {
        const api = deps.getApi();
        if (!api || !api.skills) return () => undefined;
        const skills = api.skills;
        const setActive = (active: boolean): void => {
          // Best effort: a failed watch only means no automatic refresh (Refresh still works).
          skills.watch({ active, projectId }).catch(() => undefined);
        };
        setActive(true);
        let stopped = false;
        const unsubscribe = skills.onInvalidated((event) => {
          if (stopped) return;
          // Global locations belong to every scope; another project's event is not ours.
          if (event.projectId !== projectId && event.projectId !== null) return;
          // Forced: Main's short cache would otherwise answer with the listing it invalidated.
          void get().list(projectId, { force: true });
        });
        return () => {
          stopped = true;
          unsubscribe();
          setActive(false);
        };
      },

      setScopeChoice: (choice) => set({ scopeChoice: choice }),
      setQuery: (query) => set({ query }),
      toggleAgent: (agent) => set((s) => ({ agents: toggled(s.agents, agent) })),
      toggleScope: (scope) => set((s) => ({ scopeFilter: toggled(s.scopeFilter, scope) })),
      toggleState: (state) => set((s) => ({ states: toggled(s.states, state) })),
      toggleChange: (change) => set((s) => ({ changes: toggled(s.changes, change) })),
      toggleDuplicates: () => set((s) => ({ duplicates: !s.duplicates })),
      clearFilters: () => set({ query: '', agents: [], scopeFilter: [], states: [], changes: [], duplicates: false }),
      setContentMode: (mode) => set({ contentMode: mode }),
      toggleLocations: () => set((s) => ({ locationsOpen: !s.locationsOpen })),
      requestSearchFocus: () => set((s) => ({ searchFocusRequest: s.searchFocusRequest + 1 })),
    };
  });
}

export const useSkillsStore = createSkillsStore({ getApi: getTermHubApi, now: () => Date.now() });

/** Effective `projectId` of the listing: the selected project unless "Global only" (or no project). */
export function effectiveProjectId(choice: ScopeChoice, selectedProjectId: string | null): string | null {
  return choice === 'project' ? selectedProjectId : null;
}

/**
 * While mounted (the Skills view is visible) on a scope: lists it, has Main
 * watch its locations (re-listing on invalidation) and lists again when the
 * window regains focus. Everything stops on scope change / unmount.
 */
export function useSkillsWatch(projectId: string | null): void {
  useEffect(() => {
    const store = useSkillsStore.getState();
    void store.list(projectId);
    const stop = store.watch(projectId);
    const onFocus = (): void => void useSkillsStore.getState().list(projectId);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      stop();
    };
  }, [projectId]);
}
