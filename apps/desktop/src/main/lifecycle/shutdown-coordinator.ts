import { describeError, type Logger } from '../logger';

/**
 * Ordered, idempotent shutdown sequence (Electron-free, unit-tested).
 *
 * Steps run sequentially in registration order. Each step is bounded by its
 * own timeout and a failing/timed-out step never prevents the next ones:
 * the app must always be able to quit.
 */
export interface ShutdownStep {
  name: string;
  run: () => void | Promise<void>;
  /** Upper bound for this step; the sequence moves on once it elapses. */
  timeoutMs: number;
}

export type StepOutcome = 'done' | 'timeout' | 'failed';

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

export class ShutdownCoordinator {
  private readonly steps: ShutdownStep[] = [];
  private running: Promise<void> | null = null;

  constructor(private readonly logger: Logger) {}

  /** Appends a step. Steps added after the sequence started are ignored. */
  addStep(step: ShutdownStep): void {
    if (this.running) {
      this.logger.warn('shutdown step registered too late', { step: step.name });
      return;
    }
    this.steps.push(step);
  }

  get started(): boolean {
    return this.running !== null;
  }

  /** Runs the sequence once; later calls return the same promise. Never rejects. */
  run(reason: string): Promise<void> {
    if (!this.running) this.running = this.runSteps(reason);
    return this.running;
  }

  private async runSteps(reason: string): Promise<void> {
    this.logger.info('shutdown started', { reason });
    for (const step of this.steps) {
      const outcome = await this.runStep(step);
      if (outcome === 'done') this.logger.info('shutdown step done', { step: step.name });
      else if (outcome === 'timeout') this.logger.warn('shutdown step timed out', { step: step.name });
    }
    this.logger.info('shutdown complete', { reason });
  }

  private async runStep(step: ShutdownStep): Promise<StepOutcome> {
    try {
      // Promise.resolve().then() also turns a synchronous throw into a rejection.
      return await withTimeout(Promise.resolve().then(step.run), step.timeoutMs);
    } catch (err) {
      this.logger.error('shutdown step failed', { step: step.name, error: describeError(err) });
      return 'failed';
    }
  }
}
