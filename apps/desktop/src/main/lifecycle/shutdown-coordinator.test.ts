import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '../logger';
import { ShutdownCoordinator } from './shutdown-coordinator';

const logger = (): Logger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('ShutdownCoordinator', () => {
  it('runs steps sequentially in registration order', async () => {
    const order: string[] = [];
    const c = new ShutdownCoordinator(logger());
    c.addStep({
      name: 'detach',
      timeoutMs: 1000,
      run: async () => {
        await new Promise((r) => setTimeout(r, 10));
        order.push('detach');
      },
    });
    c.addStep({ name: 'close-db', timeoutMs: 1000, run: () => void order.push('close-db') });
    await c.run('test');
    expect(order).toEqual(['detach', 'close-db']);
  });

  it('is idempotent: concurrent and later calls share one run', async () => {
    const step = vi.fn();
    const c = new ShutdownCoordinator(logger());
    c.addStep({ name: 's', timeoutMs: 1000, run: step });
    const a = c.run('a');
    const b = c.run('b');
    expect(a).toBe(b);
    await a;
    await c.run('c');
    expect(step).toHaveBeenCalledOnce();
    expect(c.started).toBe(true);
  });

  it('continues after a failing or timed-out step and never rejects', async () => {
    const log = logger();
    const last = vi.fn();
    const c = new ShutdownCoordinator(log);
    c.addStep({
      name: 'throws',
      timeoutMs: 1000,
      run: () => {
        throw new Error('sync failure');
      },
    });
    c.addStep({ name: 'hangs', timeoutMs: 20, run: () => new Promise<void>(() => undefined) });
    c.addStep({ name: 'last', timeoutMs: 1000, run: last });
    await expect(c.run('test')).resolves.toBeUndefined();
    expect(last).toHaveBeenCalledOnce();
    expect(log.error).toHaveBeenCalledWith('shutdown step failed', expect.objectContaining({ step: 'throws' }));
    expect(log.warn).toHaveBeenCalledWith('shutdown step timed out', { step: 'hangs' });
  });

  it('ignores steps registered after the sequence started', async () => {
    const late = vi.fn();
    const c = new ShutdownCoordinator(logger());
    const running = c.run('test');
    c.addStep({ name: 'late', timeoutMs: 1000, run: late });
    await running;
    expect(late).not.toHaveBeenCalled();
  });
});
