import { useEffect } from 'react';
import { create } from 'zustand';
import type { ClaudeUsageStatus } from '@termhub/shared';
import { CLAUDE_USAGE_REFRESH_INTERVAL_MS } from '@termhub/shared/constants';

import { claudeUsageKey, type ClaudeUsageFetchError } from '@renderer/lib/claude-usage';
import { createGitScheduler, type GitScheduler } from '@renderer/lib/git-scheduler';
import { createKeyedRunner } from '@renderer/lib/keyed-runner';
import { getTermHubApi, PRELOAD_MISSING_MESSAGE } from '@renderer/lib/termhub-api';

/**
 * Best-effort Claude Code context usage (Phase 11, accepted-risk feature):
 * mirrors Phase 7's GitService / git-store pattern exactly, but keyed only by
 * TermHub session id (there is no "project" variant: usage belongs to one
 * conversation). Reuses the generic scheduler built for Git polling — it is
 * free of anything Git-specific.
 */

export interface ClaudeUsageEntry {
  status: ClaudeUsageStatus | null;
  error: ClaudeUsageFetchError | null;
  loading: boolean;
}

interface ClaudeUsageState {
  entries: Record<string, ClaudeUsageEntry>;
  refresh: (sessionId: string) => Promise<void>;
}

const EMPTY_ENTRY: ClaudeUsageEntry = { status: null, error: null, loading: false };

async function fetchStatus(sessionId: string): Promise<{ status: ClaudeUsageStatus } | { error: ClaudeUsageFetchError }> {
  const api = getTermHubApi();
  if (!api || !api.agents) return { error: { code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE } };
  try {
    const result = await api.agents.claudeUsage({ sessionId });
    return result.ok ? { status: result.data } : { error: { code: result.error.code, message: result.error.message } };
  } catch (cause) {
    return { error: { code: 'IPC_FAILURE', message: cause instanceof Error ? cause.message : String(cause) } };
  }
}

export const useClaudeUsageStore = create<ClaudeUsageState>()((set) => {
  const runner = createKeyedRunner({
    onStart: (key) => patch(key, { loading: true }),
    onEnd: (key) => patch(key, { loading: false }),
  });

  function patch(key: string, change: Partial<ClaudeUsageEntry>): void {
    set((s) => ({ entries: { ...s.entries, [key]: { ...(s.entries[key] ?? EMPTY_ENTRY), ...change } } }));
  }

  return {
    entries: {},
    refresh: (sessionId) => {
      const key = claudeUsageKey(sessionId);
      return runner.request(key, false, async () => {
        const result = await fetchStatus(sessionId);
        if ('status' in result) patch(key, { status: result.status, error: null });
        else patch(key, { error: result.error });
      });
    },
  };
});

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
    intervalMs: CLAUDE_USAGE_REFRESH_INTERVAL_MS,
    initiallyActive: windowActive(),
    subscribeEnvironment,
    refresh: (key) => {
      const sessionId = key.startsWith('session:') ? key.slice('session:'.length) : null;
      if (sessionId) void useClaudeUsageStore.getState().refresh(sessionId);
    },
  });
  return scheduler;
}

/**
 * Displays the Claude Code context usage of `sessionId` (null: nothing).
 * While mounted, it is watched: fetched now, on focus, and periodically
 * while the window is visible and focused.
 */
export function useClaudeUsage(sessionId: string | null): ClaudeUsageEntry {
  const key = sessionId ? claudeUsageKey(sessionId) : null;
  useEffect(() => {
    if (!key) return undefined;
    return getScheduler().watch(key);
  }, [key]);
  return useClaudeUsageStore((s) => (key ? s.entries[key] : undefined)) ?? EMPTY_ENTRY;
}
