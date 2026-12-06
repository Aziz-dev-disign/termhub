import { describe, expect, it, vi } from 'vitest';

import { createKeyedRunner } from './keyed-runner';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('createKeyedRunner', () => {
  it('keeps one run in flight per key and coalesces requests into one forced follow-up', async () => {
    const gates = [deferred(), deferred()];
    const calls: boolean[] = [];
    const run = vi.fn(async (force: boolean) => {
      calls.push(force);
      await gates[calls.length - 1]!.promise;
    });
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const runner = createKeyedRunner({ onStart, onEnd });

    const first = runner.request('k', false, run);
    void runner.request('k', false, run);
    void runner.request('k', true, run);
    void runner.request('k', false, run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(runner.isRunning('k')).toBe(true);

    gates[0]!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([false, true]);
    gates[1]!.resolve();
    await first;
    expect(calls).toEqual([false, true]);
    expect(runner.isRunning('k')).toBe(false);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('runs different keys independently and survives a failing run', async () => {
    const runner = createKeyedRunner();
    const a = vi.fn(async () => {
      throw new Error('boom');
    });
    const b = vi.fn(async () => {});
    await expect(runner.request('a', false, a)).rejects.toThrow('boom');
    await runner.request('b', false, b);
    expect(runner.isRunning('a')).toBe(false);
    await expect(runner.request('a', false, a)).rejects.toThrow('boom');
    expect(a).toHaveBeenCalledTimes(2);
  });
});
