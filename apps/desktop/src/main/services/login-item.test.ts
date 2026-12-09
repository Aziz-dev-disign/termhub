import { describe, expect, it, vi } from 'vitest';
import {
  createElectronLoginItemBackend,
  createFakeLoginItemBackend,
  FAKE_LOGIN_ITEM_FAILURE_MESSAGE,
  resolveLoginItemSupport,
  toLoginItemStatus,
  type ElectronLoginItemApi,
} from './login-item';

function electronApi(status?: string, openAtLogin = false) {
  const api = {
    getLoginItemSettings: vi.fn(() => ({ openAtLogin, ...(status !== undefined ? { status } : {}) })),
    setLoginItemSettings: vi.fn(),
  } satisfies ElectronLoginItemApi;
  return api;
}

describe('resolveLoginItemSupport', () => {
  it('development build: unsupported, the Electron API is never touched', () => {
    const electron = vi.fn(() => electronApi('enabled'));
    expect(resolveLoginItemSupport({ isPackaged: false, platform: 'darwin', electron })).toEqual({
      supported: false,
      reason: 'development',
    });
    expect(electron).not.toHaveBeenCalled();
  });

  it('not macOS: unsupported', () => {
    const electron = vi.fn(() => electronApi());
    expect(resolveLoginItemSupport({ isPackaged: true, platform: 'linux', electron })).toEqual({
      supported: false,
      reason: 'unsupported',
    });
    expect(electron).not.toHaveBeenCalled();
  });

  it('installed app on macOS: Electron API with type mainAppService', () => {
    const api = electronApi('not-registered');
    const support = resolveLoginItemSupport({ isPackaged: true, platform: 'darwin', electron: () => api });
    expect(support.supported).toBe(true);
    if (!support.supported) return;
    expect(support.backend.read()).toEqual({ openAtLogin: false, status: 'not-registered' });
    expect(api.getLoginItemSettings).toHaveBeenCalledWith({ type: 'mainAppService' });
    support.backend.write(true);
    expect(api.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, type: 'mainAppService' });
  });

  it('the fake hook is used in a development build only (never the Electron API)', () => {
    const electron = vi.fn(() => electronApi());
    const dev = resolveLoginItemSupport({ isPackaged: false, platform: 'darwin', fakeMode: 'enabled', electron });
    expect(dev.supported).toBe(true);
    expect(electron).not.toHaveBeenCalled();
    const packaged = resolveLoginItemSupport({ isPackaged: true, platform: 'darwin', fakeMode: 'enabled', electron });
    expect(packaged.supported).toBe(true);
    expect(electron).toHaveBeenCalledTimes(1);
  });
});

describe('Electron backend', () => {
  it('drops an unknown status (older API) and keeps openAtLogin', () => {
    const backend = createElectronLoginItemBackend(electronApi('weird', true));
    expect(backend.read()).toEqual({ openAtLogin: true, status: undefined });
  });
});

describe('toLoginItemStatus', () => {
  it.each([
    [{ openAtLogin: true, status: 'enabled' as const }, { enabled: true, requiresApproval: false }],
    [{ openAtLogin: true, status: 'requires-approval' as const }, { enabled: true, requiresApproval: true }],
    [{ openAtLogin: false, status: 'not-registered' as const }, { enabled: false, requiresApproval: false }],
    [{ openAtLogin: false, status: 'not-found' as const }, { enabled: false, requiresApproval: false }],
    [{ openAtLogin: true }, { enabled: true, requiresApproval: false }],
    [{ openAtLogin: false }, { enabled: false, requiresApproval: false }],
  ])('%j -> %j', (reading, expected) => {
    expect(toLoginItemStatus(reading)).toEqual({ supported: true, ...expected });
  });
});

describe('fake backend (test hook)', () => {
  it('enables and disables in memory', () => {
    const fake = createFakeLoginItemBackend('not-registered');
    fake.write(true);
    expect(fake.read()).toEqual({ openAtLogin: true, status: 'enabled' });
    fake.write(false);
    expect(fake.read()).toEqual({ openAtLogin: false, status: 'not-registered' });
  });

  it('requires-approval stays waiting for approval when enabled', () => {
    const fake = createFakeLoginItemBackend('requires-approval');
    fake.write(true);
    expect(fake.read().status).toBe('requires-approval');
    fake.write(false);
    expect(fake.read().status).toBe('not-registered');
  });

  it('fail: every write throws, the status stays not-registered', () => {
    const fake = createFakeLoginItemBackend('fail');
    expect(() => fake.write(true)).toThrow(FAKE_LOGIN_ITEM_FAILURE_MESSAGE);
    expect(fake.read().status).toBe('not-registered');
  });
});
