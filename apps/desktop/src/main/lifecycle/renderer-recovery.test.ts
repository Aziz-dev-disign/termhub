import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '../logger';
import {
  CRASH_WINDOW_MS,
  CrashWindowPolicy,
  MAX_CRASHES,
  RendererRecovery,
  type RecoveryChoice,
  type RendererRecoveryDeps,
} from './renderer-recovery';

const logger = (): Logger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
}

describe('CrashWindowPolicy', () => {
  it('defaults to 3 crashes within 60 s', () => {
    expect(MAX_CRASHES).toBe(3);
    expect(CRASH_WINDOW_MS).toBe(60_000);
  });

  it('reloads the first two crashes and prompts on the third within the window', () => {
    const c = clock();
    const p = new CrashWindowPolicy({ now: c.now });
    expect(p.record()).toBe('reload');
    c.advance(10_000);
    expect(p.record()).toBe('reload');
    c.advance(10_000);
    expect(p.record()).toBe('prompt');
    expect(p.recentCount()).toBe(3);
  });

  it('forgets crashes older than the window (sliding)', () => {
    const c = clock();
    const p = new CrashWindowPolicy({ now: c.now });
    expect(p.record()).toBe('reload'); // t=0
    c.advance(40_000);
    expect(p.record()).toBe('reload'); // t=40s
    c.advance(20_000); // t=60s: the first crash is exactly out of the window
    expect(p.record()).toBe('reload');
    expect(p.recentCount()).toBe(2);
    c.advance(1_000);
    expect(p.record()).toBe('prompt'); // 40s, 60s, 61s
  });

  it('keeps prompting while the window still holds enough crashes', () => {
    const c = clock();
    const p = new CrashWindowPolicy({ now: c.now });
    p.record();
    p.record();
    expect(p.record()).toBe('prompt');
    c.advance(1_000);
    expect(p.record()).toBe('prompt');
    c.advance(CRASH_WINDOW_MS);
    expect(p.record()).toBe('reload');
  });

  it('honours custom bounds and rejects invalid ones', () => {
    const p = new CrashWindowPolicy({ maxCrashes: 1, windowMs: 5, now: () => 0 });
    expect(p.record()).toBe('prompt');
    expect(() => new CrashWindowPolicy({ maxCrashes: 0 })).toThrow(RangeError);
    expect(() => new CrashWindowPolicy({ windowMs: 0 })).toThrow(RangeError);
  });
});

function setup(overrides: Partial<RendererRecoveryDeps> = {}) {
  const c = clock();
  const order: string[] = [];
  const deps: RendererRecoveryDeps = {
    policy: new CrashWindowPolicy({ now: c.now }),
    isWindowAlive: () => true,
    isQuitting: () => false,
    releaseClients: vi.fn(async () => void order.push('release')),
    reload: vi.fn(() => void order.push('reload')),
    quit: vi.fn(() => void order.push('quit')),
    promptUser: vi.fn(async (): Promise<RecoveryChoice> => 'reload'),
    logger: logger(),
    ...overrides,
  };
  return { deps, recovery: new RendererRecovery(deps), clock: c, order };
}

describe('RendererRecovery', () => {
  it('ignores a clean exit entirely', async () => {
    const { deps, recovery } = setup();
    expect(await recovery.handleGone('clean-exit')).toBe('ignored');
    expect(deps.releaseClients).not.toHaveBeenCalled();
    expect(deps.reload).not.toHaveBeenCalled();
  });

  it('releases the clients, then reloads, and logs only the reason', async () => {
    const { deps, recovery, order } = setup();
    expect(await recovery.handleGone('crashed')).toBe('reloaded');
    expect(order).toEqual(['release', 'reload']);
    expect(deps.logger.warn).toHaveBeenCalledWith('renderer process gone', { reason: 'crashed' });
  });

  it('still reloads when releasing the clients fails', async () => {
    const { deps, recovery } = setup({ releaseClients: vi.fn(async () => Promise.reject(new Error('boom'))) });
    expect(await recovery.handleGone('oom')).toBe('reloaded');
    expect(deps.reload).toHaveBeenCalledOnce();
  });

  it('prompts on the third crash within 60 s instead of reloading; "reload" reloads', async () => {
    const { deps, recovery, clock: c } = setup();
    expect(await recovery.handleGone('crashed')).toBe('reloaded');
    c.advance(5_000);
    expect(await recovery.handleGone('killed')).toBe('reloaded');
    c.advance(5_000);
    expect(deps.promptUser).not.toHaveBeenCalled();
    expect(await recovery.handleGone('crashed')).toBe('reloaded');
    expect(deps.promptUser).toHaveBeenCalledOnce();
    expect(deps.reload).toHaveBeenCalledTimes(3);
    expect(deps.quit).not.toHaveBeenCalled();
  });

  it('"quit" performs a normal quit and does not reload', async () => {
    const { deps, recovery } = setup({ promptUser: vi.fn(async (): Promise<RecoveryChoice> => 'quit') });
    await recovery.handleGone('crashed');
    await recovery.handleGone('crashed');
    expect(await recovery.handleGone('crashed')).toBe('quit');
    expect(deps.quit).toHaveBeenCalledOnce();
    expect(deps.reload).toHaveBeenCalledTimes(2);
  });

  it('falls back to a normal quit when the prompt fails', async () => {
    const { deps, recovery } = setup({ promptUser: vi.fn(async () => Promise.reject(new Error('no ui'))) });
    await recovery.handleGone('crashed');
    await recovery.handleGone('crashed');
    expect(await recovery.handleGone('crashed')).toBe('quit');
    expect(deps.quit).toHaveBeenCalledOnce();
    expect(deps.logger.error).toHaveBeenCalled();
  });

  it('never reloads nor prompts while the app is quitting (clients still released)', async () => {
    const { deps, recovery } = setup({ isQuitting: () => true });
    for (let i = 0; i < 4; i++) expect(await recovery.handleGone('crashed')).toBe('ignored');
    expect(deps.releaseClients).toHaveBeenCalledTimes(4);
    expect(deps.reload).not.toHaveBeenCalled();
    expect(deps.promptUser).not.toHaveBeenCalled();
    expect(deps.quit).not.toHaveBeenCalled();
  });

  it('is a no-op on a closed window', async () => {
    const { deps, recovery } = setup({ isWindowAlive: () => false });
    expect(await recovery.handleGone('crashed')).toBe('ignored');
    expect(deps.reload).not.toHaveBeenCalled();
  });

  it('does not reload if the app started quitting or the window closed while prompting', async () => {
    let quitting = false;
    const { deps, recovery } = setup({
      isQuitting: () => quitting,
      promptUser: vi.fn(async (): Promise<RecoveryChoice> => {
        quitting = true;
        return 'reload';
      }),
    });
    await recovery.handleGone('crashed');
    await recovery.handleGone('crashed');
    expect(await recovery.handleGone('crashed')).toBe('ignored');
    expect(deps.reload).toHaveBeenCalledTimes(2);

    let alive = true;
    const b = setup({
      isWindowAlive: () => alive,
      promptUser: vi.fn(async (): Promise<RecoveryChoice> => {
        alive = false;
        return 'reload';
      }),
    });
    await b.recovery.handleGone('crashed');
    await b.recovery.handleGone('crashed');
    expect(await b.recovery.handleGone('crashed')).toBe('ignored');
    expect(b.deps.reload).toHaveBeenCalledTimes(2);
  });

  it('shows a single prompt at a time', async () => {
    let answer: (c: RecoveryChoice) => void = () => undefined;
    const { deps, recovery } = setup({
      promptUser: vi.fn(() => new Promise<RecoveryChoice>((r) => (answer = r))),
    });
    await recovery.handleGone('crashed');
    await recovery.handleGone('crashed');
    const third = recovery.handleGone('crashed');
    await vi.waitFor(() => expect(deps.promptUser).toHaveBeenCalledOnce());
    expect(await recovery.handleGone('crashed')).toBe('busy');
    answer('reload');
    expect(await third).toBe('reloaded');
    expect(deps.promptUser).toHaveBeenCalledOnce();
  });
});
