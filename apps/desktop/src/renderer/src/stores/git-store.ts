import { useEffect } from 'react';
import { create } from 'zustand';
import type { GitStatus } from '@termhub/shared';
import { GIT_REFRESH_INTERVAL_MS } from '@termhub/shared/constants';

import { createGitScheduler, type GitScheduler } from '@renderer/lib/git-scheduler';
import { gitKey, gitRequest, type GitFetchError, type GitTarget } from '@renderer/lib/git-status';
import { createKeyedRunner } from '@renderer/lib/keyed-runner';
import { getTermHubApi, PRELOAD_MISSING_MESSAGE } from '@renderer/lib/termhub-api';

/**
 * READ-ONLY Git status (Phase 7). Main runs Git (never anything that writes
 * the repository or contacts the network); this store mirrors the latest
 * status per target key (`project:<id>` / `session:<id>`).
 *
 * - One request in flight per key; a refresh asked meanwhile runs once after
 *   it (forced if any of the coalesced asks was forced). Requests never stack.
 * - Only displayed targets are refreshed (see `useGitStatus` and
 *   lib/git-scheduler for the policy: visible+focused polling, focus,
 *   selection change, sessions:changed).
 */

export interface GitEntry {
  /** Latest status received (kept while a refresh runs, to avoid flicker). */
  status: GitStatus | null;
  /** IPC failure of the latest request (status is then the last known one, or null). */
  error: GitFetchError | null;
  loading: boolean;
}

interface GitState {
  entries: Record<string, GitEntry>;
  /** Set by `revealPanel` (status bar click): the project Git panel scrolls into view, then consumes it. */
  revealPending: boolean;
  refresh: (target: GitTarget, opts?: { force?: boolean }) => Promise<void>;
  revealPanel: () => void;
  consumeReveal: () => void;
}

const EMPTY_ENTRY: GitEntry = { status: null, error: null, loading: false };

/** key -> target, so the scheduler (which works with keys) can refresh it. */
const targets = new Map<string, GitTarget>();

async function fetchStatus(target: GitTarget, force: boolean): Promise<{ status: GitStatus } | { error: GitFetchError }> {
  const api = getTermHubApi();
  // `git` may be absent at runtime if the preload is older than the renderer.
  if (!api || !api.git) return { error: { code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE } };
  try {
    const result = await api.git.status(gitRequest(target, force));
    return result.ok ? { status: result.data } : { error: { code: result.error.code, message: result.error.message } };
  } catch (cause) {
    return { error: { code: 'IPC_FAILURE', message: cause instanceof Error ? cause.message : String(cause) } };
  }
}

export const useGitStore = create<GitState>()((set) => {
  const runner = createKeyedRunner({
    onStart: (key) => patch(key, { loading: true }),
    onEnd: (key) => patch(key, { loading: false }),
  });

  function patch(key: string, change: Partial<GitEntry>): void {
    set((s) => ({ entries: { ...s.entries, [key]: { ...(s.entries[key] ?? EMPTY_ENTRY), ...change } } }));
  }

  return {
    entries: {},
    revealPending: false,

    refresh: (target, opts) => {
      const key = gitKey(target);
      targets.set(key, target);
      return runner.request(key, opts?.force ?? false, async (force) => {
        const result = await fetchStatus(target, force);
        if ('status' in result) patch(key, { status: result.status, error: null });
        else patch(key, { error: result.error });
      });
    },

    revealPanel: () => set({ revealPending: true }),
    consumeReveal: () => set({ revealPending: false }),
  };
});

function windowActive(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

/** DOM / IPC listeners, installed only while something is watched. */
function subscribeEnvironment(scheduler: GitScheduler): () => void {
  const sync = (): void => scheduler.setActive(windowActive());
  window.addEventListener('focus', sync);
  window.addEventListener('blur', sync);
  document.addEventListener('visibilitychange', sync);
  const unsubscribeSessions = getTermHubApi()?.sessions.onChanged(() => scheduler.sessionsChanged());
  sync();
  return () => {
    window.removeEventListener('focus', sync);
    window.removeEventListener('blur', sync);
    document.removeEventListener('visibilitychange', sync);
    unsubscribeSessions?.();
  };
}

let scheduler: GitScheduler | null = null;

function getScheduler(): GitScheduler {
  scheduler ??= createGitScheduler({
    intervalMs: GIT_REFRESH_INTERVAL_MS,
    initiallyActive: windowActive(),
    subscribeEnvironment,
    refresh: (key, force) => {
      const target = targets.get(key);
      if (target) void useGitStore.getState().refresh(target, { force });
    },
  });
  return scheduler;
}

/**
 * Displays the Git status of `target` (null: nothing). While mounted, the
 * target is watched: refreshed now, on focus, periodically while the window
 * is visible and focused, and on sessions:changed for session targets.
 */
export function useGitStatus(target: GitTarget | null): GitEntry & { key: string | null } {
  const key = target ? gitKey(target) : null;
  if (target && key) targets.set(key, target);
  useEffect(() => {
    if (!key) return undefined;
    return getScheduler().watch(key);
  }, [key]);
  const entry = useGitStore((s) => (key ? s.entries[key] : undefined)) ?? EMPTY_ENTRY;
  return { ...entry, key };
}
