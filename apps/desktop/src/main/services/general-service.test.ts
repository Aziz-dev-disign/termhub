import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type TermHubDatabase } from '@termhub/database';
import { DEFAULT_GENERAL_PREFERENCES, type GeneralState } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { GENERAL_PREFERENCE_KEY, GeneralService } from './general-service';
import { createFakeLoginItemBackend, type LoginItemBackend, type LoginItemSupport } from './login-item';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

const tmpDirs: string[] = [];
const dbs: TermHubDatabase[] = [];

afterEach(() => {
  while (dbs.length > 0) dbs.pop()?.close();
  while (tmpDirs.length > 0) rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

function openTestDatabase(): TermHubDatabase {
  const dir = mkdtempSync(join(tmpdir(), 'termhub-general-'));
  tmpDirs.push(dir);
  const db = openDatabase({ filePath: join(dir, 'termhub.db'), migrationsFolder: MIGRATIONS });
  dbs.push(db);
  return db;
}

function setup(
  options: { database?: TermHubDatabase | null; loginItem?: LoginItemSupport } = {},
) {
  const db = options.database !== undefined ? options.database : openTestDatabase();
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const broadcast = vi.fn<(state: GeneralState) => void>();
  const provider = { database: db };
  const service = new GeneralService({
    database: provider,
    logger,
    broadcast,
    loginItem: options.loginItem ?? { supported: false, reason: 'development' },
  });
  return { service, db, logger, broadcast, provider };
}

describe('GeneralService preferences', () => {
  it('returns the defaults (all true) when nothing is stored', () => {
    const { service } = setup();
    expect(service.getState()).toEqual({
      preferences: { restoreWorkspace: true, confirmBeforeQuit: true, confirmSessionDeletion: true },
      loginItem: { supported: false, reason: 'development' },
    });
  });

  it('setPreferences merges the patch, persists under general.preferences and broadcasts', () => {
    const { service, db, broadcast } = setup();
    const state = service.setPreferences({ patch: { confirmBeforeQuit: false } });
    expect(state.preferences).toEqual({ ...DEFAULT_GENERAL_PREFERENCES, confirmBeforeQuit: false });
    expect(db!.preferences.get(GENERAL_PREFERENCE_KEY)?.value).toEqual({
      restoreWorkspace: true,
      confirmBeforeQuit: false,
      confirmSessionDeletion: true,
    });
    expect(broadcast).toHaveBeenCalledWith(state);

    const next = service.setPreferences({ patch: { restoreWorkspace: false } });
    expect(next.preferences).toEqual({ restoreWorkspace: false, confirmBeforeQuit: false, confirmSessionDeletion: true });
    expect(service.getPreferences()).toEqual(next.preferences);
  });

  it('an undefined patch field never erases a stored value', () => {
    const { service } = setup();
    service.setPreferences({ patch: { confirmSessionDeletion: false } });
    const state = service.setPreferences({ patch: { confirmSessionDeletion: undefined } as never });
    expect(state.preferences.confirmSessionDeletion).toBe(false);
  });

  it('merges valid stored fields over the defaults; invalid ones fall back and are logged without values', () => {
    const { service, db, logger } = setup();
    db!.preferences.set(GENERAL_PREFERENCE_KEY, {
      restoreWorkspace: false,
      confirmBeforeQuit: 'secret-value',
      somethingElse: 'other-secret',
    });
    expect(service.getPreferences()).toEqual({ ...DEFAULT_GENERAL_PREFERENCES, restoreWorkspace: false });
    expect(logger.warn).toHaveBeenCalledWith('stored preference has invalid fields; defaults used for them', {
      key: GENERAL_PREFERENCE_KEY,
      invalidFields: ['confirmBeforeQuit'],
      unknownFields: 1,
    });
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/secret|somethingElse/);
  });

  it.each([[42], ['text'], [[true]], [null]])('a stored non-object (%j) gives the defaults', (value) => {
    const { service, db, logger } = setup();
    db!.preferences.set(GENERAL_PREFERENCE_KEY, value);
    expect(service.getPreferences()).toEqual(DEFAULT_GENERAL_PREFERENCES);
    expect(logger.warn).toHaveBeenCalledWith('stored preference is invalid; using defaults', { key: GENERAL_PREFERENCE_KEY });
  });

  it('a write after an invalid stored value keeps only valid fields', () => {
    const { service, db } = setup();
    db!.preferences.set(GENERAL_PREFERENCE_KEY, { confirmBeforeQuit: 3, junk: true });
    service.setPreferences({ patch: { restoreWorkspace: false } });
    expect(db!.preferences.get(GENERAL_PREFERENCE_KEY)?.value).toEqual({
      restoreWorkspace: false,
      confirmBeforeQuit: true,
      confirmSessionDeletion: true,
    });
  });

  it('without a database: reads give the defaults, mutations fail with DATABASE_UNAVAILABLE', () => {
    const { service, broadcast } = setup({ database: null });
    expect(service.getState().preferences).toEqual(DEFAULT_GENERAL_PREFERENCES);
    let error: unknown;
    try {
      service.setPreferences({ patch: { restoreWorkspace: false } });
    } catch (err) {
      error = err;
    }
    expect(toIpcFailure(error)).toMatchObject({ ok: false, error: { code: 'DATABASE_UNAVAILABLE' } });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('a read error gives the defaults (logged)', () => {
    const throwing = {
      preferences: {
        get: () => {
          throw new Error('disk I/O error');
        },
      },
    } as unknown as TermHubDatabase;
    const { service, logger } = setup({ database: throwing });
    expect(service.getPreferences()).toEqual(DEFAULT_GENERAL_PREFERENCES);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('a failing broadcast does not report a failure for a committed write', () => {
    const { service, broadcast, logger } = setup();
    broadcast.mockImplementation(() => {
      throw new Error('window gone');
    });
    expect(service.setPreferences({ patch: { confirmBeforeQuit: false } }).preferences.confirmBeforeQuit).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('general broadcast failed', { error: 'Error' });
  });
});

describe('GeneralService launch at login', () => {
  it.each(['development', 'unsupported'] as const)(
    'unsupported (%s): reported in the state, setLaunchAtLogin refused with LOGIN_ITEM_UNSUPPORTED',
    (reason) => {
      const { service, broadcast } = setup({ loginItem: { supported: false, reason } });
      expect(service.getState().loginItem).toEqual({ supported: false, reason });
      let error: unknown;
      try {
        service.setLaunchAtLogin({ enabled: true });
      } catch (err) {
        error = err;
      }
      expect(toIpcFailure(error)).toMatchObject({ ok: false, error: { code: 'LOGIN_ITEM_UNSUPPORTED' } });
      expect(broadcast).not.toHaveBeenCalled();
    },
  );

  it('reads the system state on every getState (never stored)', () => {
    const backend = createFakeLoginItemBackend('not-registered');
    const { service, db } = setup({ loginItem: { supported: true, backend } });
    expect(service.getState().loginItem).toEqual({ supported: true, enabled: false, requiresApproval: false });
    backend.write(true); // changed outside TermHub (System Settings)
    expect(service.getState().loginItem).toEqual({ supported: true, enabled: true, requiresApproval: false });
    expect(db!.preferences.list().map((entry) => entry.key)).not.toContain('general.loginItem');
  });

  it('enables and disables, then broadcasts the state read back from the system', () => {
    const backend = createFakeLoginItemBackend('not-registered');
    const write = vi.spyOn(backend, 'write');
    const { service, broadcast } = setup({ loginItem: { supported: true, backend } });
    const on = service.setLaunchAtLogin({ enabled: true });
    expect(write).toHaveBeenLastCalledWith(true);
    expect(on.loginItem).toEqual({ supported: true, enabled: true, requiresApproval: false });
    expect(broadcast).toHaveBeenLastCalledWith(on);
    const off = service.setLaunchAtLogin({ enabled: false });
    expect(write).toHaveBeenLastCalledWith(false);
    expect(off.loginItem).toEqual({ supported: true, enabled: false, requiresApproval: false });
  });

  it('requires-approval is reported as registered and needing approval', () => {
    const backend = createFakeLoginItemBackend('requires-approval');
    const { service } = setup({ loginItem: { supported: true, backend } });
    expect(service.getState().loginItem).toEqual({ supported: true, enabled: true, requiresApproval: true });
    expect(service.setLaunchAtLogin({ enabled: true }).loginItem).toEqual({
      supported: true,
      enabled: true,
      requiresApproval: true,
    });
  });

  it('a system error becomes LOGIN_ITEM_FAILED with the system message only', () => {
    const backend: LoginItemBackend = {
      read: () => ({ openAtLogin: false, status: 'not-registered' }),
      write: () => {
        throw new Error('Operation not permitted');
      },
    };
    const { service, broadcast } = setup({ loginItem: { supported: true, backend } });
    let error: unknown;
    try {
      service.setLaunchAtLogin({ enabled: true });
    } catch (err) {
      error = err;
    }
    expect(toIpcFailure(error)).toEqual({
      ok: false,
      error: { code: 'LOGIN_ITEM_FAILED', message: 'macOS refused to change the login item: Operation not permitted' },
    });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('a change macOS silently did not apply is LOGIN_ITEM_FAILED, never a success', () => {
    const backend: LoginItemBackend = {
      read: () => ({ openAtLogin: false, status: 'not-found' }),
      write: () => undefined,
    };
    const { service, broadcast } = setup({ loginItem: { supported: true, backend } });
    let error: unknown;
    try {
      service.setLaunchAtLogin({ enabled: true });
    } catch (err) {
      error = err;
    }
    expect(toIpcFailure(error)).toMatchObject({ ok: false, error: { code: 'LOGIN_ITEM_FAILED' } });
    // Windows still get the real state.
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('a status read error is reported as unsupported (logged), preferences still returned', () => {
    const backend: LoginItemBackend = {
      read: () => {
        throw new Error('boom');
      },
      write: () => undefined,
    };
    const { service, logger } = setup({ loginItem: { supported: true, backend } });
    expect(service.getState()).toEqual({
      preferences: DEFAULT_GENERAL_PREFERENCES,
      loginItem: { supported: false, reason: 'unsupported' },
    });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('launch at login works without a database (it is not stored)', () => {
    const backend = createFakeLoginItemBackend('not-registered');
    const { service } = setup({ database: null, loginItem: { supported: true, backend } });
    expect(service.setLaunchAtLogin({ enabled: true }).loginItem).toMatchObject({ enabled: true });
  });
});
