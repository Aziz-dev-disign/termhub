import { useEffect } from 'react';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { ChangeArea, ChangeEntry, ChangesListing, ChangesRepository, TermHubApi } from '@termhub/shared';
import { GIT_REFRESH_INTERVAL_MS } from '@termhub/shared/constants';

// Relative imports: this store is unit-tested (with a fake API) without the `@renderer` alias.
import { findEntry, sameKey, type EntryKey, type FilterKind } from '../lib/changes-filter';
import { listingEntries, reconcileSelection } from '../lib/changes-selection';
import type { ShownDiff } from '../lib/diff-display';
import { createGitScheduler, type GitScheduler } from '../lib/git-scheduler';
import { createKeyedRunner } from '../lib/keyed-runner';
import { getTermHubApi, PRELOAD_MISSING_MESSAGE } from '../lib/termhub-api';

/**
 * File Changes Explorer (Agent Intelligence phase 1, READ-ONLY).
 *
 * Per project: the latest listing Main produced, its freshness and the
 * selected entry with its diff. Nothing here can change a file or the
 * repository: the API only lists, diffs and reveals in Finder.
 *
 * Freshness rules (never show stale data as current):
 * - a failed refresh keeps the last data but sets `status: 'error'` and
 *   `lastError`; the view then marks it as not current;
 * - the selection is kept by key (area + path) across refreshes and remapped
 *   to the new entry id; if the entry's fingerprint changed, the old diff is
 *   kept only as `outdated` (status `loading`) while the new one is fetched;
 *   if the entry disappeared, nothing is selected and `selectionGone` is set;
 * - a `stale` diff answer lists again (forced) and retries once;
 *   `cancelled` answers (superseded by a newer request) are ignored.
 */

export type ListingStatus = 'idle' | 'loading' | 'refreshing' | 'ready' | 'error';

/** An IPC-level failure, or a Git failure of a refresh while older repository data is kept. */
export interface ChangesFetchError {
  code: string;
  message: string;
}

export interface DiffState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Key the diff (or the request in flight) belongs to. */
  key: EntryKey | null;
  /** Fingerprint of the entry requested / described. */
  fingerprint: string | null;
  /**
   * Last diff received for `key`. While `status` is `loading` it is the
   * PREVIOUS version (shown dimmed as outdated), never presented as current.
   */
  diff: ShownDiff | null;
  /** IPC failure, or `STALE_RETRY` when the file kept changing during the retry. */
  error: ChangesFetchError | null;
}

export interface ProjectChanges {
  data: ChangesListing | null;
  status: ListingStatus;
  lastError: ChangesFetchError | null;
  /** Epoch ms of the last successful refresh (null: never). */
  lastSuccessAt: number | null;
  selected: EntryKey | null;
  /** The previously selected file is no longer in the list (cleared by the next selection). */
  selectionGone: boolean;
  diff: DiffState;
}

export const EMPTY_DIFF: DiffState = { status: 'idle', key: null, fingerprint: null, diff: null, error: null };

export const EMPTY_PROJECT_CHANGES: ProjectChanges = {
  data: null,
  status: 'idle',
  lastError: null,
  lastSuccessAt: null,
  selected: null,
  selectionGone: false,
  diff: EMPTY_DIFF,
};

export interface ChangesState {
  projects: Record<string, ProjectChanges>;
  /** View filters (kept while the app runs, shared by every project). */
  query: string;
  kinds: FilterKind[];
  collapsed: ChangeArea[];
  /** Incremented to ask the view to focus its search field (⌘F / Find menu). */
  searchFocusRequest: number;

  refresh: (projectId: string, opts?: { force?: boolean }) => Promise<void>;
  select: (projectId: string, key: EntryKey | null) => void;
  /** Re-requests the diff of the selection (Retry button). */
  reloadDiff: (projectId: string) => void;
  dismissSelectionGone: (projectId: string) => void;
  /** Shows the selected entry in Finder; resolves with the error to show inline, or null. */
  reveal: (projectId: string, key: EntryKey) => Promise<ChangesFetchError | null>;
  setQuery: (query: string) => void;
  toggleKind: (kind: FilterKind) => void;
  clearFilters: () => void;
  toggleCollapsed: (area: ChangeArea) => void;
  requestSearchFocus: () => void;
}

export interface ChangesStoreDeps {
  getApi: () => TermHubApi | null;
  now: () => number;
}

type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ChangesFetchError };

async function call<T>(
  deps: ChangesStoreDeps,
  run: (changes: TermHubApi['changes']) => Promise<{ ok: true; data: T } | { ok: false; error: { code: string; message: string } }>,
): Promise<ApiResult<T>> {
  const api = deps.getApi();
  // `changes` may be absent at runtime if the preload is older than the renderer.
  if (!api || !api.changes) return { ok: false, error: { code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE } };
  try {
    const result = await run(api.changes);
    return result.ok
      ? { ok: true, data: result.data }
      : { ok: false, error: { code: result.error.code, message: result.error.message } };
  } catch (cause) {
    return { ok: false, error: { code: 'IPC_FAILURE', message: cause instanceof Error ? cause.message : String(cause) } };
  }
}

function repository(listing: ChangesListing | null): ChangesRepository | null {
  return listing?.state === 'repository' ? listing : null;
}

/** Fingerprint of the diff state that is still usable for `key` (null: none / failed). */
function usableFingerprint(diff: DiffState, key: EntryKey | null): string | null {
  if (!sameKey(diff.key, key) || diff.status === 'error' || diff.status === 'idle') return null;
  return diff.fingerprint;
}

export function createChangesStore(deps: ChangesStoreDeps): UseBoundStore<StoreApi<ChangesState>> {
  return create<ChangesState>()((set, get) => {
    const runner = createKeyedRunner();
    /** Latest diff request per project: older answers are dropped. */
    const diffTokens = new Map<string, number>();

    function current(projectId: string): ProjectChanges {
      return get().projects[projectId] ?? EMPTY_PROJECT_CHANGES;
    }

    function patch(projectId: string, change: Partial<ProjectChanges>): void {
      set((s) => ({ projects: { ...s.projects, [projectId]: { ...(s.projects[projectId] ?? EMPTY_PROJECT_CHANGES), ...change } } }));
    }

    function nextToken(projectId: string): number {
      const token = (diffTokens.get(projectId) ?? 0) + 1;
      diffTokens.set(projectId, token);
      return token;
    }

    async function list(projectId: string, force: boolean, reconcileDiff: boolean): Promise<void> {
      const before = current(projectId);
      patch(projectId, { status: before.data ? 'refreshing' : 'loading' });
      const result = await call(deps, (changes) => changes.list(force ? { projectId, force: true } : { projectId }));
      if (!result.ok) {
        patch(projectId, { status: 'error', lastError: result.error });
        return;
      }
      const listing = result.data;
      const prev = current(projectId);
      // A Git failure after a good listing: keep the old data, flagged as not current.
      if (listing.state === 'error' && prev.data?.state === 'repository') {
        patch(projectId, { status: 'error', lastError: { code: 'GIT_ERROR', message: listing.reason } });
        return;
      }
      const reconciled = reconcileSelection(prev.selected, usableFingerprint(prev.diff, prev.selected), listing);
      const change: Partial<ProjectChanges> = {
        data: listing,
        status: 'ready',
        lastError: null,
        lastSuccessAt: deps.now(),
        selected: reconciled.selected,
        selectionGone: reconciled.gone || (prev.selectionGone && reconciled.selected === null),
      };
      if (reconciled.diff === 'clear') {
        nextToken(projectId); // drops any diff answer in flight
        change.diff = EMPTY_DIFF;
      }
      patch(projectId, change);
      if (reconciled.diff === 'refetch' && reconcileDiff) void loadDiff(projectId, 0);
    }

    async function loadDiff(projectId: string, attempt: 0 | 1): Promise<void> {
      const token = nextToken(projectId);
      const state = current(projectId);
      const repo = repository(state.data);
      const key = state.selected;
      const entry: ChangeEntry | null = repo ? findEntry(repo.entries, key) : null;
      if (!repo || !key || !entry) {
        patch(projectId, { diff: EMPTY_DIFF });
        return;
      }
      patch(projectId, {
        diff: {
          status: 'loading',
          key,
          fingerprint: entry.fingerprint,
          // The previous diff of the SAME file stays visible, as outdated, until the new one arrives.
          diff: sameKey(state.diff.key, key) ? state.diff.diff : null,
          error: null,
        },
      });
      const result = await call(deps, (changes) => changes.diff({ projectId, scanId: repo.scanId, entryId: entry.id }));
      if (diffTokens.get(projectId) !== token) return;
      if (!result.ok) {
        patch(projectId, { diff: { ...current(projectId).diff, status: 'error', error: result.error } });
        return;
      }
      const diff = result.data;
      if (diff.kind === 'cancelled') return;
      if (diff.kind === 'stale') {
        if (attempt === 1) {
          patch(projectId, {
            diff: {
              ...current(projectId).diff,
              status: 'error',
              error: { code: 'STALE_RETRY', message: 'The file kept changing while it was read.' },
            },
          });
          return;
        }
        await runner.request(projectId, true, (force) => list(projectId, force, false));
        if (diffTokens.get(projectId) !== token) return;
        void loadDiff(projectId, 1);
        return;
      }
      patch(projectId, { diff: { status: 'ready', key, fingerprint: diff.fingerprint, diff, error: null } });
    }

    return {
      projects: {},
      query: '',
      kinds: [],
      collapsed: [],
      searchFocusRequest: 0,

      refresh: (projectId, opts) =>
        runner.request(projectId, opts?.force ?? false, (force) => list(projectId, force, true)),

      select: (projectId, key) => {
        const state = current(projectId);
        if (key === null) {
          nextToken(projectId);
          patch(projectId, { selected: null, selectionGone: false, diff: EMPTY_DIFF });
          return;
        }
        if (sameKey(state.selected, key) && state.diff.status !== 'error' && state.diff.status !== 'idle') {
          if (state.selectionGone) patch(projectId, { selectionGone: false });
          return;
        }
        patch(projectId, { selected: key, selectionGone: false });
        void loadDiff(projectId, 0);
      },

      reloadDiff: (projectId) => {
        if (current(projectId).selected) void loadDiff(projectId, 0);
      },

      dismissSelectionGone: (projectId) => patch(projectId, { selectionGone: false }),

      reveal: async (projectId, key) => {
        const repo = repository(current(projectId).data);
        const entry = repo ? findEntry(repo.entries, key) : null;
        if (!repo || !entry) return { code: 'STALE_SCAN', message: 'The file is no longer in the list.' };
        const result = await call(deps, (changes) => changes.reveal({ projectId, scanId: repo.scanId, entryId: entry.id }));
        if (result.ok) return null;
        if (result.error.code === 'STALE_SCAN') void get().refresh(projectId, { force: true });
        return result.error;
      },

      setQuery: (query) => set({ query }),
      toggleKind: (kind) =>
        set((s) => ({ kinds: s.kinds.includes(kind) ? s.kinds.filter((k) => k !== kind) : [...s.kinds, kind] })),
      clearFilters: () => set({ query: '', kinds: [] }),
      toggleCollapsed: (area) =>
        set((s) => ({
          collapsed: s.collapsed.includes(area) ? s.collapsed.filter((a) => a !== area) : [...s.collapsed, area],
        })),
      requestSearchFocus: () => set((s) => ({ searchFocusRequest: s.searchFocusRequest + 1 })),
    };
  });
}

export const useChangesStore = createChangesStore({ getApi: getTermHubApi, now: () => Date.now() });

/** Entries of the listing of `projectId` (empty unless it is a repository). */
export function projectEntries(state: ProjectChanges): ChangeEntry[] {
  return listingEntries(state.data);
}

// ---------------------------------------------------------------------------
// Refresh policy: the Git status scheduler (lib/git-scheduler), with its own
// instance: refreshed when the view shows a project (and on project switch),
// every GIT_REFRESH_INTERVAL_MS while the window is visible and focused, and
// when the window becomes active again. Explicit Refresh is forced.
// ---------------------------------------------------------------------------

function windowActive(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

function subscribeEnvironment(scheduler: GitScheduler): () => void {
  const sync = (): void => scheduler.setActive(windowActive());
  window.addEventListener('focus', sync);
  window.addEventListener('blur', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    window.removeEventListener('focus', sync);
    window.removeEventListener('blur', sync);
    document.removeEventListener('visibilitychange', sync);
  };
}

let scheduler: GitScheduler | null = null;

function getScheduler(): GitScheduler {
  scheduler ??= createGitScheduler({
    intervalMs: GIT_REFRESH_INTERVAL_MS,
    initiallyActive: windowActive(),
    subscribeEnvironment,
    refresh: (projectId, force) => void useChangesStore.getState().refresh(projectId, { force }),
  });
  return scheduler;
}

/** While mounted with a project, the Changes view keeps its listing fresh (see above). */
export function useChangesWatch(projectId: string | null): void {
  useEffect(() => {
    if (!projectId) return undefined;
    return getScheduler().watch(projectId);
  }, [projectId]);
}
