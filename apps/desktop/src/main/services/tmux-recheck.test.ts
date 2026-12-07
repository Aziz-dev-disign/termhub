import { describe, expect, it, vi } from 'vitest';
import type { SystemInfo } from '@termhub/shared';
import type { Logger } from '../logger';
import { TmuxRecheck } from './tmux-recheck';

const logger = (): Logger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function info(available: boolean): SystemInfo {
  return {
    appVersion: '0.0.0',
    platform: 'darwin',
    arch: 'arm64',
    versions: { electron: 'x', node: 'x', chrome: 'x' },
    tmux: available ? { available: true, path: '/opt/homebrew/bin/tmux', version: '3.5' } : { available: false, reason: 'missing' },
    socketName: 'termhub-test',
    database: { status: 'error', path: ':memory:', message: 'x', recoverable: false },
  } as SystemInfo;
}

function setup(availability: boolean[]) {
  const calls: string[] = [];
  const terminal = { initialize: vi.fn(async () => void calls.push('initialize')) };
  const systemInfo = {
    getInfo: vi.fn(async () => {
      calls.push('getInfo');
      return info(availability.shift() ?? false);
    }),
  };
  const sessions = {
    reconcile: vi.fn(async () => void calls.push('reconcile')),
    notifyChanged: vi.fn(() => void calls.push('notify')),
  };
  const recheck = new TmuxRecheck({ terminal, systemInfo, sessions, logger: logger() });
  return { recheck, calls, sessions };
}

describe('TmuxRecheck (Phase 10)', () => {
  it('tmux still missing: returns the info, no reconciliation, no broadcast', async () => {
    const { recheck, calls } = setup([false]);
    await expect(recheck.recheck()).resolves.toMatchObject({ tmux: { available: false } });
    expect(calls).toEqual(['initialize', 'getInfo']);
  });

  it('tmux found: engine started, reconciliation, then sessions:changed', async () => {
    const { recheck, calls } = setup([true]);
    await expect(recheck.recheck()).resolves.toMatchObject({ tmux: { available: true } });
    expect(calls).toEqual(['initialize', 'getInfo', 'reconcile', 'notify']);
  });

  it('a reconciliation failure does not fail the re-check', async () => {
    const { recheck, sessions } = setup([true]);
    sessions.reconcile.mockRejectedValueOnce(new Error('boom'));
    await expect(recheck.recheck()).resolves.toMatchObject({ tmux: { available: true } });
    expect(sessions.notifyChanged).toHaveBeenCalledTimes(1);
  });

  it('is serialized: concurrent calls share one run; a later call runs again', async () => {
    const { recheck, calls } = setup([false, true]);
    const [a, b] = await Promise.all([recheck.recheck(), recheck.recheck()]);
    expect(a).toBe(b);
    expect(calls).toEqual(['initialize', 'getInfo']);
    await expect(recheck.recheck()).resolves.toMatchObject({ tmux: { available: true } });
  });
});

describe('TmuxRecheck with the real TerminalService (tmux installed while running)', () => {
  it('finds tmux on re-check after a failed startup, without relaunch', async () => {
    const { TerminalService } = await import('./terminal-service');
    const { SystemInfoService } = await import('./system-info-service');
    const { TmuxNotFoundError } = await import('@termhub/terminal-engine');
    let installed = false;
    const createEngine = vi.fn(async () => {
      if (!installed) throw new TmuxNotFoundError('tmux was not found');
      return { getTmuxInfo: async () => ({ path: '/opt/homebrew/bin/tmux', version: '3.5a' }) } as never;
    });
    const terminal = new TerminalService({ createEngine });
    const systemInfo = new SystemInfoService({
      appVersion: '0.0.0',
      socketName: 'termhub-test',
      getTmuxStatus: () => terminal.getTmuxStatus(),
      getDatabaseStatus: () => ({ status: 'error', path: ':memory:', message: 'x', recoverable: false }),
    });
    const sessions = { reconcile: vi.fn(async () => undefined), notifyChanged: vi.fn() };
    const recheck = new TmuxRecheck({ terminal, systemInfo, sessions, logger: logger() });

    await terminal.initialize(); // startup: tmux missing (never fatal)
    await expect(recheck.recheck()).resolves.toMatchObject({ tmux: { available: false } });
    expect(sessions.reconcile).not.toHaveBeenCalled();

    installed = true; // e.g. `brew install tmux`
    await expect(recheck.recheck()).resolves.toMatchObject({
      tmux: { available: true, path: '/opt/homebrew/bin/tmux', version: '3.5a' },
    });
    expect(sessions.reconcile).toHaveBeenCalledTimes(1);
    expect(sessions.notifyChanged).toHaveBeenCalledTimes(1);
  });
});
