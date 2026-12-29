import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../logger';
import { ensureWslKeepAlive, KEEPALIVE_SLEEP_SECONDS } from './wsl-keepalive';

const logger = { debug() {}, info() {}, warn: vi.fn(), error() {} } as unknown as Logger;
const dir = mkdtempSync(path.join(tmpdir(), 'th-keepalive-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const launcher = { file: 'wsl.exe', prefixArgs: ['-d', 'Ubuntu', '--exec'] };

describe('ensureWslKeepAlive', () => {
  it('starts one detached sleep behind the launcher and remembers its pid', async () => {
    const stateFile = path.join(dir, 'a.json');
    const spawnHost = vi.fn(() => 4242);
    expect(await ensureWslKeepAlive({ launcher, stateFile, logger, spawnHost, isAliveWslHost: async () => false })).toBe('started');
    expect(spawnHost).toHaveBeenCalledWith('wsl.exe', ['-d', 'Ubuntu', '--exec', 'sleep', KEEPALIVE_SLEEP_SECONDS]);
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({ pid: 4242 });
  });

  it('does not pile up: a live wsl.exe host from a previous run is reused', async () => {
    const stateFile = path.join(dir, 'b.json');
    writeFileSync(stateFile, JSON.stringify({ pid: 777 }));
    const spawnHost = vi.fn(() => 1);
    expect(await ensureWslKeepAlive({ launcher, stateFile, logger, spawnHost, isAliveWslHost: async (pid) => pid === 777 })).toBe('already');
    expect(spawnHost).not.toHaveBeenCalled();
  });

  it('a recycled pid (not a wsl.exe any more) or a garbage state file starts a new one', async () => {
    const stateFile = path.join(dir, 'c.json');
    writeFileSync(stateFile, '{not json');
    const spawnHost = vi.fn(() => 9);
    expect(await ensureWslKeepAlive({ launcher, stateFile, logger, spawnHost, isAliveWslHost: async () => false })).toBe('started');
    writeFileSync(stateFile, JSON.stringify({ pid: 5 }));
    expect(await ensureWslKeepAlive({ launcher, stateFile, logger, spawnHost, isAliveWslHost: async () => false })).toBe('started');
    expect(spawnHost).toHaveBeenCalledTimes(2);
  });

  it('never throws', async () => {
    const stateFile = path.join(dir, 'missing-dir', 'd.json');
    expect(await ensureWslKeepAlive({ launcher, stateFile, logger, spawnHost: () => 3, isAliveWslHost: async () => false })).toBe('failed');
    expect(await ensureWslKeepAlive({ launcher, stateFile: path.join(dir, 'e.json'), logger, spawnHost: () => undefined, isAliveWslHost: async () => false })).toBe('failed');
  });
});

const REAL = process.env.TERMHUB_TEST_WSL;
describe.skipIf(!REAL || process.platform !== 'win32')('keepalive against a real wsl.exe (Windows CI)', () => {
  it('starts a detached wsl.exe that outlives the call, is reused, and can be stopped', async () => {
    const stateFile = path.join(dir, 'real.json');
    const real = { file: 'wsl.exe', prefixArgs: ['-d', REAL!, '--exec'] };
    expect(await ensureWslKeepAlive({ launcher: real, stateFile, logger })).toBe('started');
    const pid = (JSON.parse(readFileSync(stateFile, 'utf8')) as { pid: number }).pid;
    await new Promise((r) => setTimeout(r, 3000));
    const { defaultIsAliveWslHost } = await import('./wsl-keepalive');
    expect(await defaultIsAliveWslHost(pid)).toBe(true);
    expect(await ensureWslKeepAlive({ launcher: real, stateFile, logger })).toBe('already');
    process.kill(pid);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await defaultIsAliveWslHost(pid)).toBe(false);
  }, 60_000);
});
