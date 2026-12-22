import { prepareWslEngine, type WslEngineSetup } from './wsl-engine';
import type { WslExec } from './wsl-environment';

/**
 * The WSL setup of this run, shared by everything that has to reach into the
 * distribution (terminal engine, agents, shell history, paths). Detection is
 * lazy and only a SUCCESS is cached: a missing WSL / tmux is re-detected on the
 * next call (after the user installed it), never remembered as a failure.
 */
export class WslRuntime {
  private ready: WslEngineSetup | null = null;
  private pending: Promise<WslEngineSetup> | null = null;

  constructor(private readonly options: { configuredDistro: string | null; exec?: WslExec }) {}

  /** Detects (or returns the cached setup). Throws WslSetupError (a TMUX_NOT_FOUND) when something is missing. */
  get(): Promise<WslEngineSetup> {
    if (this.ready) return Promise.resolve(this.ready);
    this.pending ??= prepareWslEngine(this.options)
      .then((setup) => {
        this.ready = setup;
        return setup;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  /** The setup if detection already succeeded, else null (never triggers a detection). */
  peek(): WslEngineSetup | null {
    return this.ready;
  }

  /** Forget the cached setup (e.g. the distribution was reinstalled). */
  reset(): void {
    this.ready = null;
  }
}
