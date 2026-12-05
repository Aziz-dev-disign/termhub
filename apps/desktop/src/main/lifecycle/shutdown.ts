import { app } from 'electron';
import { createLogger, describeError } from '../logger';

const log = createLogger('lifecycle');

/** Upper bound for detaching clients before the app is allowed to quit. */
export const DETACH_TIMEOUT_MS = 3000;

export async function withTimeout(task: Promise<void>, ms: number): Promise<'done' | 'timeout'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
  });
  try {
    return await Promise.race([task.then(() => 'done' as const), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Detaches every PTY client before quitting. tmux sessions (and the tmux
 * server) are never killed: they must survive the app.
 *
 * Uses the preventDefault + re-quit pattern on `before-quit`.
 */
export function installQuitHandlers(detachAll: () => Promise<void>): void {
  let shutdown: Promise<void> | null = null;
  let readyToQuit = false;

  const runDetach = async (reason: string): Promise<void> => {
    try {
      const outcome = await withTimeout(detachAll(), DETACH_TIMEOUT_MS);
      if (outcome === 'timeout') log.warn('detach timed out', { reason });
      else log.info('all clients detached', { reason });
    } catch (err) {
      log.error('detach failed', { reason, error: describeError(err) });
    }
  };

  app.on('before-quit', (event) => {
    if (readyToQuit) return;
    event.preventDefault();
    if (shutdown) return;
    shutdown = runDetach('quit').finally(() => {
      readyToQuit = true;
      // Re-quit on a fresh macrotask: if detach settled synchronously, a
      // nested app.quit() would run inside the native quit call that is
      // being cancelled, and its quitting state would be overwritten (the app
      // then stays alive with no window).
      setImmediate(() => app.quit());
    });
  });

  app.on('window-all-closed', () => {
    // macOS: the app stays alive without windows (standard behaviour).
    // Clients are detached either way; tmux sessions keep running.
    void runDetach('window-all-closed').then(() => {
      if (process.platform !== 'darwin') app.quit();
    });
  });

  // Note: Electron handles SIGINT/SIGTERM natively by calling app.quit(), so
  // terminal signals also go through `before-quit` above.
}
