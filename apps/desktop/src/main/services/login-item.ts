import type { LoginItemStatus } from '@termhub/shared';

/**
 * Settings lot 3 — the macOS login item (SMAppService main app service).
 * TermHub stores nothing: the system is the source of truth and is read
 * again every time.
 */

/** `app.getLoginItemSettings().status` on macOS (electron.d.ts). */
export type SystemLoginItemStatus = 'not-registered' | 'enabled' | 'requires-approval' | 'not-found';

export const SYSTEM_LOGIN_ITEM_STATUSES: readonly SystemLoginItemStatus[] = [
  'not-registered',
  'enabled',
  'requires-approval',
  'not-found',
];

/** What the backend reports: `status` may be missing (legacy API before SMAppService). */
export interface LoginItemReading {
  openAtLogin: boolean;
  status?: SystemLoginItemStatus | undefined;
}

/** Narrow wrapper around `app.get/setLoginItemSettings` (injected; faked in tests). */
export interface LoginItemBackend {
  read(): LoginItemReading;
  /** May throw: the message is the system's (no path, no secret). */
  write(openAtLogin: boolean): void;
}

/** Either a usable backend, or the reason the login item is not offered. */
export type LoginItemSupport =
  | { supported: true; backend: LoginItemBackend }
  | { supported: false; reason: 'development' | 'unsupported' };

/** Minimal surface of Electron's `app` used here (looked up by the caller). */
export interface ElectronLoginItemApi {
  getLoginItemSettings(options?: { type: 'mainAppService' }): { openAtLogin: boolean; status?: string };
  setLoginItemSettings(settings: { openAtLogin: boolean; type?: 'mainAppService' }): void;
}

/** Windows: the plain Run-key login item of the installed app (no SMAppService, no approval step). */
export function createWindowsLoginItemBackend(api: ElectronLoginItemApi): LoginItemBackend {
  return {
    read: () => ({ openAtLogin: api.getLoginItemSettings().openAtLogin === true }),
    write: (openAtLogin) => api.setLoginItemSettings({ openAtLogin }),
  };
}

export function isSystemLoginItemStatus(value: unknown): value is SystemLoginItemStatus {
  return typeof value === 'string' && (SYSTEM_LOGIN_ITEM_STATUSES as readonly string[]).includes(value);
}

/** Backend on Electron's API, always for the main app (`type: 'mainAppService'`). */
export function createElectronLoginItemBackend(api: ElectronLoginItemApi): LoginItemBackend {
  return {
    read: () => {
      const settings = api.getLoginItemSettings({ type: 'mainAppService' });
      return {
        openAtLogin: settings.openAtLogin === true,
        status: isSystemLoginItemStatus(settings.status) ? settings.status : undefined,
      };
    },
    write: (openAtLogin) => api.setLoginItemSettings({ openAtLogin, type: 'mainAppService' }),
  };
}

/**
 * Test-only in-memory login item (TERMHUB_LOGIN_ITEM_FAKE, ignored when
 * packaged). Never touches the real macOS login items.
 *
 * - `not-registered` / `not-found` / `enabled`: initial status; enabling
 *   gives `enabled`, disabling `not-registered`.
 * - `requires-approval`: initial status; enabling keeps asking for approval.
 * - `fail`: starts `not-registered`; every write throws.
 */
export type FakeLoginItemMode = SystemLoginItemStatus | 'fail';

export const FAKE_LOGIN_ITEM_MODES: readonly FakeLoginItemMode[] = [...SYSTEM_LOGIN_ITEM_STATUSES, 'fail'];

export const FAKE_LOGIN_ITEM_FAILURE_MESSAGE = 'The operation could not be completed (fake login item).';

export function createFakeLoginItemBackend(mode: FakeLoginItemMode): LoginItemBackend {
  let status: SystemLoginItemStatus = mode === 'fail' ? 'not-registered' : mode;
  return {
    read: () => ({ openAtLogin: status === 'enabled' || status === 'requires-approval', status }),
    write: (openAtLogin) => {
      if (mode === 'fail') throw new Error(FAKE_LOGIN_ITEM_FAILURE_MESSAGE);
      status = openAtLogin ? (mode === 'requires-approval' ? 'requires-approval' : 'enabled') : 'not-registered';
    },
  };
}

/**
 * Decides whether the login item is offered:
 * - test hook (development builds only; the caller passes nothing when packaged) -> fake;
 * - not macOS / Windows -> unsupported (Linux has no login item API);
 * - development build -> unsupported ('development'): registering would add
 *   the Electron binary, not TermHub, to the login items;
 * - installed app -> Electron's API.
 */
export function resolveLoginItemSupport(options: {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  fakeMode?: FakeLoginItemMode | undefined;
  electron: () => ElectronLoginItemApi;
}): LoginItemSupport {
  if (!options.isPackaged && options.fakeMode !== undefined) {
    return { supported: true, backend: createFakeLoginItemBackend(options.fakeMode) };
  }
  if (options.platform !== 'darwin' && options.platform !== 'win32') return { supported: false, reason: 'unsupported' };
  if (!options.isPackaged) return { supported: false, reason: 'development' };
  if (options.platform === 'win32') return { supported: true, backend: createWindowsLoginItemBackend(options.electron()) };
  return { supported: true, backend: createElectronLoginItemBackend(options.electron()) };
}

/** Maps the system reading to the contract. */
export function toLoginItemStatus(reading: LoginItemReading): LoginItemStatus {
  switch (reading.status) {
    case 'enabled':
      return { supported: true, enabled: true, requiresApproval: false };
    case 'requires-approval':
      // Registered, but macOS will not launch it until the user allows it.
      return { supported: true, enabled: true, requiresApproval: true };
    case 'not-registered':
    case 'not-found':
      return { supported: true, enabled: false, requiresApproval: false };
    default:
      // No SMAppService status (older API): openAtLogin is all we know.
      return { supported: true, enabled: reading.openAtLogin, requiresApproval: false };
  }
}
