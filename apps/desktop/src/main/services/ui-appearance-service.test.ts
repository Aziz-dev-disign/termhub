import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type TermHubDatabase } from '@termhub/database';
import { DEFAULT_UI_APPEARANCE, type UiAppearanceState } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { createFakeSystemTheme, type FakeSystemAppearance, type SystemTheme } from './system-theme';
import { UI_APPEARANCE_PREFERENCE_KEY, UiAppearanceService, WINDOW_BACKGROUND } from './ui-appearance-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

const tmpDirs: string[] = [];
const dbs: TermHubDatabase[] = [];

afterEach(() => {
  while (dbs.length > 0) dbs.pop()?.close();
  while (tmpDirs.length > 0) rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

function openTestDatabase(): TermHubDatabase {
  const dir = mkdtempSync(join(tmpdir(), 'termhub-ui-appearance-'));
  tmpDirs.push(dir);
  const db = openDatabase({ filePath: join(dir, 'termhub.db'), migrationsFolder: MIGRATIONS });
  dbs.push(db);
  return db;
}

function setup(options: { database?: TermHubDatabase | null; system?: FakeSystemAppearance; systemTheme?: SystemTheme } = {}) {
  const db = options.database !== undefined ? options.database : openTestDatabase();
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const broadcast = vi.fn<(state: UiAppearanceState) => void>();
  const setWindowBackground = vi.fn<(color: string) => void>();
  const fake = createFakeSystemTheme(options.system ?? 'dark');
  const systemTheme = options.systemTheme ?? fake;
  const setThemeSource = vi.spyOn(systemTheme, 'setThemeSource');
  const service = new UiAppearanceService({
    database: { database: db },
    logger,
    systemTheme,
    setWindowBackground,
    broadcast,
  });
  return { service, db, logger, broadcast, setWindowBackground, fake, setThemeSource };
}

describe('UiAppearanceService', () => {
  it('defaults are the current TermHub look (dark), stored nowhere until a change', () => {
    const { service, db } = setup({ system: 'light' });
    expect(service.getState()).toEqual({ appearance: DEFAULT_UI_APPEARANCE, resolvedTheme: 'dark' });
    expect(service.windowBackground()).toBe('#171719');
    expect(db!.preferences.get(UI_APPEARANCE_PREFERENCE_KEY)).toBeUndefined();
  });

  it('window backgrounds: dark is the historical #171719, light is a light graphite', () => {
    expect(WINDOW_BACKGROUND).toEqual({ dark: '#171719', light: '#F7F7F8' });
  });

  it('start applies the stored theme source and window background before any window, without broadcasting', () => {
    const { service, db, setThemeSource, setWindowBackground, broadcast } = setup();
    db!.preferences.set(UI_APPEARANCE_PREFERENCE_KEY, { ...DEFAULT_UI_APPEARANCE, theme: 'light' });
    service.start();
    expect(setThemeSource).toHaveBeenLastCalledWith('light');
    expect(setWindowBackground).toHaveBeenLastCalledWith('#F7F7F8');
    expect(service.windowBackground()).toBe('#F7F7F8');
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('set merges the patch, persists under ui.appearance, applies natively and broadcasts', () => {
    const { service, db, broadcast, setThemeSource, setWindowBackground } = setup();
    service.start();
    const state = service.set({ patch: { theme: 'light', accentColor: '#55C58A' } });
    expect(state).toEqual({
      appearance: { ...DEFAULT_UI_APPEARANCE, theme: 'light', accentColor: '#55C58A' },
      resolvedTheme: 'light',
    });
    expect(db!.preferences.get(UI_APPEARANCE_PREFERENCE_KEY)?.value).toEqual(state.appearance);
    expect(setThemeSource).toHaveBeenLastCalledWith('light');
    expect(setWindowBackground).toHaveBeenLastCalledWith('#F7F7F8');
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenLastCalledWith(state);

    const next = service.set({ patch: { uiFontSize: 'larger', motion: 'reduced' } });
    expect(next.appearance).toEqual({ theme: 'light', accentColor: '#55C58A', uiFontSize: 'larger', motion: 'reduced' });
    expect(service.getAppearance()).toEqual(next.appearance);
  });

  it('an undefined patch field never erases a stored value', () => {
    const { service } = setup();
    service.set({ patch: { motion: 'full' } });
    expect(service.set({ patch: { motion: undefined } as never }).appearance.motion).toBe('full');
  });

  it("'system' resolves from the macOS appearance and sets the theme source to system", () => {
    const { service, setThemeSource, setWindowBackground } = setup({ system: 'light' });
    service.start();
    const state = service.set({ patch: { theme: 'system' } });
    expect(setThemeSource).toHaveBeenLastCalledWith('system');
    expect(state.resolvedTheme).toBe('light');
    expect(setWindowBackground).toHaveBeenLastCalledWith('#F7F7F8');
  });

  it("while 'system', a macOS switch is applied and broadcast once per actual change", () => {
    const { service, fake, broadcast, setWindowBackground } = setup({ system: 'dark' });
    service.start();
    service.set({ patch: { theme: 'system' } });
    broadcast.mockClear();
    fake.setSystemAppearance('light');
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenLastCalledWith({
      appearance: { ...DEFAULT_UI_APPEARANCE, theme: 'system' },
      resolvedTheme: 'light',
    });
    expect(setWindowBackground).toHaveBeenLastCalledWith('#F7F7F8');
    fake.setSystemAppearance('dark');
    expect(broadcast).toHaveBeenCalledTimes(2);
    expect(broadcast.mock.calls[1]![0].resolvedTheme).toBe('dark');
    expect(setWindowBackground).toHaveBeenLastCalledWith('#171719');
  });

  it("a macOS switch is ignored when the theme is forced (dark / light)", () => {
    const { service, fake, broadcast, setWindowBackground } = setup({ system: 'dark' });
    service.start();
    service.set({ patch: { theme: 'dark' } });
    broadcast.mockClear();
    setWindowBackground.mockClear();
    fake.setSystemAppearance('light');
    expect(broadcast).not.toHaveBeenCalled();
    expect(setWindowBackground).not.toHaveBeenCalled();
    expect(service.getState().resolvedTheme).toBe('dark');
  });

  it("the theme source's own synchronous `updated` does not cause a second broadcast", () => {
    let listener: (() => void) | null = null;
    let dark = true;
    const systemTheme: SystemTheme = {
      shouldUseDarkColors: () => dark,
      setThemeSource: (source) => {
        dark = source !== 'light';
        listener?.(); // Electron emits `updated` for a themeSource change
      },
      onUpdated: (l) => {
        listener = l;
        return () => {
          listener = null;
        };
      },
    };
    const { service, broadcast } = setup({ systemTheme });
    service.start();
    service.set({ patch: { theme: 'system' } });
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('dispose stops following macOS', () => {
    const { service, fake, broadcast } = setup({ system: 'dark' });
    service.start();
    service.set({ patch: { theme: 'system' } });
    broadcast.mockClear();
    service.dispose();
    fake.setSystemAppearance('light');
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('merges valid stored fields over the defaults; invalid ones fall back and are logged without values', () => {
    const { service, db, logger } = setup();
    db!.preferences.set(UI_APPEARANCE_PREFERENCE_KEY, {
      theme: 'light',
      accentColor: 'red; secret-value',
      uiFontSize: 'huge',
      somethingElse: 'other-secret',
    });
    expect(service.getAppearance()).toEqual({ ...DEFAULT_UI_APPEARANCE, theme: 'light' });
    expect(logger.warn).toHaveBeenCalledWith('stored preference has invalid fields; defaults used for them', {
      key: UI_APPEARANCE_PREFERENCE_KEY,
      invalidFields: ['accentColor', 'uiFontSize'],
      unknownFields: 1,
    });
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/secret|somethingElse|huge/);
  });

  it.each([[42], ['text'], [['dark']], [null]])('a stored non-object (%j) gives the defaults', (value) => {
    const { service, db, logger } = setup();
    db!.preferences.set(UI_APPEARANCE_PREFERENCE_KEY, value);
    expect(service.getAppearance()).toEqual(DEFAULT_UI_APPEARANCE);
    expect(logger.warn).toHaveBeenCalledWith('stored preference is invalid; using defaults', {
      key: UI_APPEARANCE_PREFERENCE_KEY,
    });
  });

  it('a write after an invalid stored value keeps only valid fields', () => {
    const { service, db } = setup();
    db!.preferences.set(UI_APPEARANCE_PREFERENCE_KEY, { motion: 7, junk: true });
    service.set({ patch: { theme: 'light' } });
    expect(db!.preferences.get(UI_APPEARANCE_PREFERENCE_KEY)?.value).toEqual({ ...DEFAULT_UI_APPEARANCE, theme: 'light' });
  });

  it('without a database: defaults (dark window), set fails with DATABASE_UNAVAILABLE and changes nothing', () => {
    const { service, broadcast, setThemeSource } = setup({ database: null, system: 'light' });
    service.start();
    expect(service.getState()).toEqual({ appearance: DEFAULT_UI_APPEARANCE, resolvedTheme: 'dark' });
    expect(service.windowBackground()).toBe('#171719');
    setThemeSource.mockClear();
    let error: unknown;
    try {
      service.set({ patch: { theme: 'light' } });
    } catch (err) {
      error = err;
    }
    expect(toIpcFailure(error)).toMatchObject({ ok: false, error: { code: 'DATABASE_UNAVAILABLE' } });
    expect(broadcast).not.toHaveBeenCalled();
    expect(setThemeSource).not.toHaveBeenCalled();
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
    expect(service.getAppearance()).toEqual(DEFAULT_UI_APPEARANCE);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('failing native calls or broadcast never report a failure for a committed write', () => {
    const { service, broadcast, setWindowBackground, setThemeSource, logger } = setup();
    broadcast.mockImplementation(() => {
      throw new Error('window gone');
    });
    setWindowBackground.mockImplementation(() => {
      throw new Error('destroyed');
    });
    setThemeSource.mockImplementation(() => {
      throw new Error('nope');
    });
    expect(service.set({ patch: { theme: 'light' } }).appearance.theme).toBe('light');
    expect(logger.warn).toHaveBeenCalledWith('ui appearance broadcast failed', { error: 'Error' });
  });
});
