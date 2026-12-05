import { app } from 'electron';
import { describeError, type Logger } from '../logger';

let installed = false;

/**
 * Last-resort error handlers for the Main process.
 *
 * Errors are logged (message + stack, Main-side only; never terminal data or
 * environment) and the app keeps running: every service guards its own
 * resources, and a crash would detach all terminals for no benefit. tmux
 * sessions are unaffected either way.
 */
export function installProcessErrorHandlers(logger: Logger): void {
  if (installed) return;
  installed = true;

  process.on('uncaughtException', (err, origin) => {
    logger.error('uncaught exception', { origin, error: describeError(err), stack: stackOf(err) });
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled promise rejection', { error: describeError(reason), stack: stackOf(reason) });
  });

  app.on('child-process-gone', (_event, details) => {
    // GPU / utility / helper processes. Renderer crashes are handled per
    // window (`render-process-gone`, see window.ts).
    const level = details.reason === 'clean-exit' ? 'info' : 'warn';
    logger[level]('child process gone', {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      name: details.name,
    });
  });
}

function stackOf(err: unknown): string | undefined {
  return err instanceof Error ? err.stack : undefined;
}
