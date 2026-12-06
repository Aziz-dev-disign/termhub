import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createGitScheduler } from './git-scheduler';

const INTERVAL = 10_000;

function setup(initiallyActive = true) {
  const refresh = vi.fn<(key: string, force: boolean) => void>();
  const cleanup = vi.fn();
  const subscribeEnvironment = vi.fn(() => cleanup);
  const scheduler = createGitScheduler({ refresh, intervalMs: INTERVAL, initiallyActive, subscribeEnvironment });
  return { refresh, cleanup, subscribeEnvironment, scheduler };
}

describe('createGitScheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('refreshes a key immediately when first watched, not again for a second watcher', () => {
    const { refresh, scheduler } = setup();
    const a = scheduler.watch('project:p1');
    const b = scheduler.watch('project:p1');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith('project:p1', false);
    a();
    expect(scheduler.watchedKeys()).toEqual(['project:p1']);
    b();
    expect(scheduler.watchedKeys()).toEqual([]);
  });

  it('polls only watched keys, only while active', () => {
    const { refresh, scheduler } = setup();
    expect(scheduler.isPolling()).toBe(false);
    const unwatch = scheduler.watch('session:s1');
    scheduler.watch('project:p1');
    refresh.mockClear();
    vi.advanceTimersByTime(INTERVAL);
    expect(refresh.mock.calls).toEqual([
      ['session:s1', false],
      ['project:p1', false],
    ]);
    unwatch();
    refresh.mockClear();
    vi.advanceTimersByTime(INTERVAL);
    expect(refresh.mock.calls).toEqual([['project:p1', false]]);

    scheduler.setActive(false);
    expect(scheduler.isPolling()).toBe(false);
    refresh.mockClear();
    vi.advanceTimersByTime(INTERVAL * 3);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes every watched key when the window becomes active again', () => {
    const { refresh, scheduler } = setup(false);
    scheduler.watch('project:p1');
    expect(scheduler.isPolling()).toBe(false);
    refresh.mockClear();
    scheduler.setActive(false);
    expect(refresh).not.toHaveBeenCalled();
    scheduler.setActive(true);
    expect(refresh).toHaveBeenCalledWith('project:p1', false);
    expect(scheduler.isPolling()).toBe(true);
    refresh.mockClear();
    scheduler.setActive(true); // already active: no extra refresh
    expect(refresh).not.toHaveBeenCalled();
  });

  it('sessionsChanged refreshes only watched session keys', () => {
    const { refresh, scheduler } = setup();
    scheduler.watch('session:s1');
    scheduler.watch('project:p1');
    refresh.mockClear();
    scheduler.sessionsChanged();
    expect(refresh.mock.calls).toEqual([['session:s1', false]]);
  });

  it('installs the environment listeners while something is watched, and stops everything after', () => {
    const { subscribeEnvironment, cleanup, scheduler, refresh } = setup();
    const a = scheduler.watch('project:p1');
    const b = scheduler.watch('session:s1');
    expect(subscribeEnvironment).toHaveBeenCalledTimes(1);
    a();
    a(); // idempotent
    expect(cleanup).not.toHaveBeenCalled();
    b();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(scheduler.isPolling()).toBe(false);
    refresh.mockClear();
    vi.advanceTimersByTime(INTERVAL * 2);
    expect(refresh).not.toHaveBeenCalled();
    scheduler.watch('project:p2');
    expect(subscribeEnvironment).toHaveBeenCalledTimes(2);
  });
});
