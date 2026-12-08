import type { SystemInfo } from '@termhub/shared';
import { describeError, type Logger } from '../logger';

export interface TmuxRecheckDeps {
  /** Starts the engine if it does not exist yet (re-resolves tmux; never throws). */
  terminal: { initialize(): Promise<void> };
  /** Reports tmux availability (via the engine) and the rest of SystemInfo. */
  systemInfo: { getInfo(): Promise<SystemInfo> };
  sessions: { reconcile(): Promise<unknown>; notifyChanged(sessionIds?: string[]): void };
  logger: Logger;
}

/**
 * Phase 10 — `system:recheck-tmux` ("Check again" on the tmux onboarding
 * screen, e.g. after `brew install tmux`). Same resolution as startup: the
 * engine is created lazily and a failed creation is never cached, so a tmux
 * installed while the app runs is found without a relaunch. When tmux is
 * available, sessions are reconciled (never killed nor relaunched) and a
 * `sessions:changed` broadcast makes renderers re-list.
 *
 * Serialized: a second call while one is in flight gets the same result.
 */
export class TmuxRecheck {
  private inFlight: Promise<SystemInfo> | null = null;

  constructor(private readonly deps: TmuxRecheckDeps) {}

  recheck(): Promise<SystemInfo> {
    if (this.inFlight) return this.inFlight;
    const run = this.run().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async run(): Promise<SystemInfo> {
    const { terminal, systemInfo, sessions, logger } = this.deps;
    await terminal.initialize();
    const info = await systemInfo.getInfo();
    logger.info('tmux re-checked', { available: info.tmux.available });
    if (info.tmux.available) {
      try {
        await sessions.reconcile();
      } catch (err) {
        logger.warn('reconciliation after tmux re-check failed', { error: describeError(err) });
      }
      sessions.notifyChanged();
    }
    return info;
  }
}
