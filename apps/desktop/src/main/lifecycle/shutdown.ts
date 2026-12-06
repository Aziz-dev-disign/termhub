import { app } from 'electron';
import { describeError, type Logger } from '../logger';
import type { ShutdownCoordinator } from './shutdown-coordinator';

/** Upper bound for detaching PTY clients before the app is allowed to quit. */
export const DETACH_TIMEOUT_MS = 3000;

export interface QuitHandlerDeps {
  coordinator: ShutdownCoordinator;
  /**
   * Detaches PTY clients when the last window closes (macOS keeps the app
   * alive). Not part of the quit sequence: the DB stays open.
   */
  detachClients: () => Promise<void>;
  logger: Logger;
}

/**
 * Wires the shutdown coordinator to Electron's quit flow using the
 * preventDefault + re-quit pattern on `before-quit`. tmux sessions (and the
 * tmux server) are never killed: they must survive the app.
 *
 * Electron handles SIGINT/SIGTERM natively by calling app.quit(), so signals
 * also go through `before-quit` (verified in Phase 3 by sending each signal to
 * the built app with an attached client: ordered shutdown logged, clients
 * detached, database closed, exit code 0, tmux session alive). No extra
 * process.on('SIGTERM') handler is installed on purpose.
 */
export function installQuitHandlers({ coordinator, detachClients, logger }: QuitHandlerDeps): void {
  let readyToQuit = false;

  app.on('before-quit', (event) => {
    if (readyToQuit) return;
    event.preventDefault();
    if (coordinator.started) return;
    void coordinator.run('quit').finally(() => {
      readyToQuit = true;
      // Re-quit on a fresh macrotask: if the sequence settled synchronously,
      // a nested app.quit() would run inside the native quit call that is
      // being cancelled, and its quitting state would be overwritten (the app
      // then stays alive with no window).
      setImmediate(() => app.quit());
    });
  });

  app.on('window-all-closed', () => {
    // macOS: the app stays alive without windows (standard behaviour).
    // Clients are detached either way; tmux sessions keep running.
    if (coordinator.started) return;
    void detachClients()
      .catch((err: unknown) => logger.error('detach failed', { error: describeError(err) }))
      .then(() => {
        if (process.platform !== 'darwin') app.quit();
      });
  });
}
