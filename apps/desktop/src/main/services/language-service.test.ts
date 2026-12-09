import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type TermHubDatabase } from '@termhub/database';
import type { LanguageState } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { LANGUAGE_PREFERENCE_KEY, LanguageService, systemLanguageOrFallback } from './language-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

const tmpDirs: string[] = [];
const dbs: TermHubDatabase[] = [];

afterEach(() => {
  while (dbs.length > 0) dbs.pop()?.close();
  while (tmpDirs.length > 0) rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

function openTestDatabase(): TermHubDatabase {
  const dir = mkdtempSync(join(tmpdir(), 'termhub-language-'));
  tmpDirs.push(dir);
  const db = openDatabase({ filePath: join(dir, 'termhub.db'), migrationsFolder: MIGRATIONS });
  dbs.push(db);
  return db;
}

function setup(options: { database?: TermHubDatabase | null; system?: readonly string[] | (() => readonly string[]) } = {}) {
  const db = options.database !== undefined ? options.database : openTestDatabase();
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const broadcast = vi.fn<(state: LanguageState) => void>();
  let system: readonly string[] = Array.isArray(options.system) ? options.system : ['en-US'];
  const systemLanguages =
    typeof options.system === 'function' ? options.system : vi.fn((): readonly string[] => system);
  const service = new LanguageService({ database: { database: db }, logger, systemLanguages, broadcast });
  return {
    service,
    db,
    logger,
    broadcast,
    setSystem: (next: readonly string[]) => {
      system = next;
    },
  };
}

describe('LanguageService', () => {
  it('defaults to system, resolved from the macOS preferred languages', () => {
    expect(setup({ system: ['fr-FR', 'en-US'] }).service.getState()).toEqual({ preference: 'system', resolved: 'fr' });
    expect(setup({ system: ['en-GB', 'fr-FR'] }).service.getState()).toEqual({ preference: 'system', resolved: 'en' });
    // First SUPPORTED language wins; unsupported ones are skipped.
    expect(setup({ system: ['de-DE', 'fr-CA'] }).service.getState()).toEqual({ preference: 'system', resolved: 'fr' });
    // Nothing supported -> English.
    expect(setup({ system: ['de-DE', 'ja-JP'] }).service.getState()).toEqual({ preference: 'system', resolved: 'en' });
    expect(setup({ system: [] }).service.getState()).toEqual({ preference: 'system', resolved: 'en' });
  });

  it('reads the system languages at call time (a macOS change is picked up at the next read)', () => {
    const { service, setSystem } = setup({ system: ['en-US'] });
    expect(service.getLanguage()).toBe('en');
    setSystem(['fr-FR']);
    expect(service.getLanguage()).toBe('fr');
  });

  it('system languages that cannot be read -> English, logged', () => {
    const { service, logger } = setup({
      system: () => {
        throw new Error('boom');
      },
    });
    expect(service.getState()).toEqual({ preference: 'system', resolved: 'en' });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('set persists under ui.language, broadcasts and notifies Main listeners (listener first)', () => {
    const { service, db, broadcast } = setup({ system: ['en-US'] });
    const listener = vi.fn();
    service.onChanged(listener);
    expect(service.set({ preference: 'fr' })).toEqual({ preference: 'fr', resolved: 'fr' });
    expect(db!.preferences.get(LANGUAGE_PREFERENCE_KEY)?.value).toBe('fr');
    expect(listener).toHaveBeenCalledWith({ preference: 'fr', resolved: 'fr' });
    expect(broadcast).toHaveBeenCalledWith({ preference: 'fr', resolved: 'fr' });
    expect(listener.mock.invocationCallOrder[0]).toBeLessThan(broadcast.mock.invocationCallOrder[0]!);
    // An explicit language ignores the system.
    expect(service.getState()).toEqual({ preference: 'fr', resolved: 'fr' });
    expect(service.set({ preference: 'system' })).toEqual({ preference: 'system', resolved: 'en' });
    expect(service.set({ preference: 'en' })).toEqual({ preference: 'en', resolved: 'en' });
  });

  it('unsubscribed listeners are not called', () => {
    const { service } = setup();
    const listener = vi.fn();
    const off = service.onChanged(listener);
    off();
    service.set({ preference: 'fr' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('a failing listener or broadcast does not fail the set (logged)', () => {
    const { service, broadcast, logger } = setup();
    service.onChanged(() => {
      throw new Error('menu');
    });
    broadcast.mockImplementation(() => {
      throw new Error('window gone');
    });
    expect(service.set({ preference: 'fr' })).toEqual({ preference: 'fr', resolved: 'fr' });
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it.each([['de'], [42], [{ preference: 'fr' }], [null], [['fr']]])(
    'an invalid stored value (%j) -> default, logged without its content',
    (value) => {
      const { service, db, logger } = setup({ system: ['fr-FR'] });
      db!.preferences.set(LANGUAGE_PREFERENCE_KEY, value as never);
      expect(service.getState()).toEqual({ preference: 'system', resolved: 'fr' });
      expect(logger.warn).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
      expect(logged).toContain(LANGUAGE_PREFERENCE_KEY);
      if (typeof value === 'string') expect(logged).not.toContain(`"${value}"`);
    },
  );

  it('no database: reads give the default, set fails with DATABASE_UNAVAILABLE and broadcasts nothing', () => {
    const { service, broadcast } = setup({ database: null, system: ['fr-BE'] });
    expect(service.getState()).toEqual({ preference: 'system', resolved: 'fr' });
    let thrown: unknown;
    try {
      service.set({ preference: 'en' });
    } catch (err) {
      thrown = err;
    }
    expect(toIpcFailure(thrown)).toMatchObject({ ok: false, error: { code: 'DATABASE_UNAVAILABLE' } });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('messages() follows the resolved language', () => {
    const { service } = setup({ system: ['en-US'] });
    expect(service.messages().menu.file).toBe('File');
    service.set({ preference: 'fr' });
    expect(service.messages().menu.file).toBe('Fichier');
  });

  it('systemLanguageOrFallback never throws', () => {
    expect(systemLanguageOrFallback(() => ['fr-FR'])).toBe('fr');
    expect(systemLanguageOrFallback(() => ['it-IT'])).toBe('en');
    expect(
      systemLanguageOrFallback(() => {
        throw new Error('not ready');
      }),
    ).toBe('en');
  });
});
