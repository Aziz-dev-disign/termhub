import { describeError, type Logger } from '../logger';

/**
 * Renderer crash recovery (Electron-free, unit-tested).
 *
 * Policy (user decision, Phase 9): when the renderer process goes away for any
 * reason other than a clean exit, the window is reloaded automatically and the
 * workspace re-attaches its tmux sessions. When MAX_CRASHES crashes happen
 * within CRASH_WINDOW_MS, automatic reloads stop and the user chooses between
 * "Reload" and "Quit" (a normal quit: clients detached, tmux preserved).
 *
 * tmux sessions are never killed here: the renderer's clients are released
 * (detached) before any reload.
 */

/** Crashes within the window that stop automatic reloads. */
export const MAX_CRASHES = 3;
/** Sliding window over which crashes are counted. */
export const CRASH_WINDOW_MS = 60_000;

export type CrashDecision = 'reload' | 'prompt';
export type RecoveryChoice = 'reload' | 'quit';

export interface CrashWindowPolicyOptions {
  maxCrashes?: number;
  windowMs?: number;
  now?: () => number;
}

/** Pure sliding-window counter: decides whether a crash reloads or prompts. */
export class CrashWindowPolicy {
  private readonly maxCrashes: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private crashes: number[] = [];

  constructor(options: CrashWindowPolicyOptions = {}) {
    this.maxCrashes = options.maxCrashes ?? MAX_CRASHES;
    this.windowMs = options.windowMs ?? CRASH_WINDOW_MS;
    this.now = options.now ?? Date.now;
    if (!Number.isInteger(this.maxCrashes) || this.maxCrashes < 1) throw new RangeError('maxCrashes must be >= 1');
    if (!(this.windowMs > 0)) throw new RangeError('windowMs must be > 0');
  }

  /** Records a crash at `now()` and returns what to do about it. */
  record(): CrashDecision {
    const t = this.now();
    this.crashes = this.crashes.filter((c) => t - c < this.windowMs);
    this.crashes.push(t);
    return this.crashes.length >= this.maxCrashes ? 'prompt' : 'reload';
  }

  /** Crashes currently inside the window (diagnostics / tests). */
  recentCount(): number {
    const t = this.now();
    return this.crashes.filter((c) => t - c < this.windowMs).length;
  }
}

export interface RendererRecoveryDeps {
  policy: CrashWindowPolicy;
  /** The window still exists (not closed / destroyed). */
  isWindowAlive: () => boolean;
  /** The app is quitting: never reload nor prompt. */
  isQuitting: () => boolean;
  /** Detaches the dead renderer's tmux clients (never kills sessions). */
  releaseClients: () => Promise<void>;
  reload: () => void;
  /** Normal quit (detach clients, close the database, tmux preserved). */
  quit: () => void;
  /** Native "Reload" / "Quit" choice. Injected so tests never show UI. */
  promptUser: () => Promise<RecoveryChoice>;
  logger: Logger;
}

export type GoneOutcome = 'ignored' | 'reloaded' | 'quit' | 'busy';

/**
 * Handles `render-process-gone` for one window. Only the reason is logged
 * (never terminal data, paths or environment).
 */
export class RendererRecovery {
  private prompting = false;

  constructor(private readonly deps: RendererRecoveryDeps) {}

  async handleGone(reason: string): Promise<GoneOutcome> {
    const { deps } = this;
    if (reason === 'clean-exit') return 'ignored';
    deps.logger.warn('renderer process gone', { reason });
    // Release first (also on quit / closed window): clients belong to the dead renderer.
    await this.release();
    if (deps.isQuitting() || !deps.isWindowAlive()) return 'ignored';
    // A prompt is already open for this window: its answer decides.
    if (this.prompting) return 'busy';

    if (deps.policy.record() === 'reload') return this.reload();

    deps.logger.warn('renderer crashed repeatedly: automatic reload stopped', {
      crashes: deps.policy.recentCount(),
    });
    this.prompting = true;
    let choice: RecoveryChoice;
    try {
      choice = await deps.promptUser();
    } catch (err) {
      // Never leave a dead window without a decision: fall back to a normal quit.
      deps.logger.error('recovery prompt failed', { error: describeError(err) });
      choice = 'quit';
    } finally {
      this.prompting = false;
    }
    if (deps.isQuitting()) return 'ignored';
    if (choice === 'quit') {
      deps.logger.info('user chose to quit after repeated renderer crashes');
      deps.quit();
      return 'quit';
    }
    if (!deps.isWindowAlive()) return 'ignored';
    deps.logger.info('user chose to reload after repeated renderer crashes');
    return this.reload();
  }

  private async release(): Promise<void> {
    try {
      await this.deps.releaseClients();
    } catch (err) {
      this.deps.logger.warn('failed to release renderer clients', { error: describeError(err) });
    }
  }

  private reload(): GoneOutcome {
    this.deps.reload();
    return 'reloaded';
  }
}
