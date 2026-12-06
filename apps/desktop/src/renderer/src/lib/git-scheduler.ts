/**
 * Refresh policy of the READ-ONLY Git status (Phase 7), free of DOM / IPC so
 * it can be unit-tested with fake timers:
 * - only WATCHED keys (status bar target, open Git panel) are ever refreshed;
 * - a key is refreshed immediately when its first watcher appears
 *   (project / session change);
 * - periodic refresh every `intervalMs`, only while the window is active
 *   (visible AND focused) and something is watched;
 * - becoming active again (focus, visible) refreshes every watched key now;
 * - `sessionsChanged()` (a session's working directory may have changed)
 *   refreshes the watched `session:*` keys;
 * - the environment listeners (focus / visibility / sessions:changed) exist
 *   only while at least one key is watched.
 *
 * In-flight dedup is the caller's `refresh` job (one request per key).
 */

export interface GitSchedulerDeps {
  refresh: (key: string, force: boolean) => void;
  intervalMs: number;
  /** Window visible and focused at creation time. */
  initiallyActive: boolean;
  /**
   * Installs the environment listeners (called when the first key becomes
   * watched); returns their cleanup (called when the last one is unwatched).
   */
  subscribeEnvironment?: (scheduler: GitScheduler) => () => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

export interface GitScheduler {
  /** Refcounted. Returns the unwatch function (idempotent). */
  watch: (key: string) => () => void;
  setActive: (active: boolean) => void;
  sessionsChanged: () => void;
  watchedKeys: () => string[];
  isPolling: () => boolean;
}

export function createGitScheduler(deps: GitSchedulerDeps): GitScheduler {
  const setTimer = deps.setInterval ?? ((fn: () => void, ms: number): unknown => globalThis.setInterval(fn, ms));
  const clearTimer =
    deps.clearInterval ?? ((handle: unknown): void => globalThis.clearInterval(handle as ReturnType<typeof setInterval>));
  const watchers = new Map<string, number>();
  let active = deps.initiallyActive;
  let timer: unknown = null;
  let unsubscribeEnvironment: (() => void) | null = null;

  const refreshAll = (): void => {
    for (const key of watchers.keys()) deps.refresh(key, false);
  };

  function syncTimer(): void {
    const shouldPoll = active && watchers.size > 0;
    if (shouldPoll && timer === null) {
      timer = setTimer(refreshAll, deps.intervalMs);
    } else if (!shouldPoll && timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  const scheduler: GitScheduler = {
    watch: (key) => {
      const count = watchers.get(key) ?? 0;
      watchers.set(key, count + 1);
      if (watchers.size === 1 && count === 0 && deps.subscribeEnvironment) {
        unsubscribeEnvironment = deps.subscribeEnvironment(scheduler);
      }
      if (count === 0) deps.refresh(key, false);
      syncTimer();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        const current = watchers.get(key) ?? 0;
        if (current <= 1) watchers.delete(key);
        else watchers.set(key, current - 1);
        if (watchers.size === 0 && unsubscribeEnvironment) {
          unsubscribeEnvironment();
          unsubscribeEnvironment = null;
        }
        syncTimer();
      };
    },
    setActive: (next) => {
      const wasActive = active;
      active = next;
      syncTimer();
      if (next && !wasActive) refreshAll();
    },
    sessionsChanged: () => {
      for (const key of watchers.keys()) if (key.startsWith('session:')) deps.refresh(key, false);
    },
    watchedKeys: () => [...watchers.keys()],
    isPolling: () => timer !== null,
  };
  return scheduler;
}
