import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type TermHubDatabase } from '@termhub/database';
import { DEFAULT_WORKSPACE_PREFERENCES, type WorkspacePreferences } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { WORKSPACE_PREFERENCE_KEY, WorkspacePreferencesService } from './workspace-preferences-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

const tmpDirs: string[] = [];
const dbs: TermHubDatabase[] = [];

afterEach(() => {
  while (dbs.length > 0) dbs.pop()?.close();
  while (tmpDirs.length > 0) rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

function openTestDatabase(): TermHubDatabase {
  const dir = mkdtempSync(join(tmpdir(), 'termhub-workspace-prefs-'));
  tmpDirs.push(dir);
  const db = openDatabase({ filePath: join(dir, 'termhub.db'), migrationsFolder: MIGRATIONS });
  dbs.push(db);
  return db;
}

function setup(options: { database?: TermHubDatabase | null } = {}) {
  const db = options.database !== undefined ? options.database : openTestDatabase();
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const broadcast = vi.fn<(prefs: WorkspacePreferences) => void>();
  const service = new WorkspacePreferencesService({ database: { database: db }, logger, broadcast });
  return { service, db, logger, broadcast };
}

const DEFAULTS: WorkspacePreferences = {
  openSessionIn: 'new-tab',
  liveTabs: 6,
  defaultAgent: 'shell',
  enabledAgents: { 'claude-code': true, codex: true },
};

describe('WorkspacePreferencesService', () => {
  it('returns the defaults (today\'s behavior) when nothing is stored', () => {
    const { service } = setup();
    expect(service.get()).toEqual(DEFAULTS);
    expect(DEFAULT_WORKSPACE_PREFERENCES).toEqual(DEFAULTS);
  });

  it('returned values are fresh copies (never the frozen defaults)', () => {
    const { service } = setup();
    const prefs = service.get();
    prefs.enabledAgents.codex = false;
    expect(service.get().enabledAgents.codex).toBe(true);
  });

  it('set merges the patch, persists under workspace.preferences and broadcasts the new preferences', () => {
    const { service, db, broadcast } = setup();
    const prefs = service.set({ patch: { openSessionIn: 'current-pane', liveTabs: 2 } });
    expect(prefs).toEqual({ ...DEFAULTS, openSessionIn: 'current-pane', liveTabs: 2 });
    expect(db!.preferences.get(WORKSPACE_PREFERENCE_KEY)?.value).toEqual(prefs);
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledWith(prefs);

    const next = service.set({ patch: { defaultAgent: 'codex' } });
    expect(next).toEqual({ ...DEFAULTS, openSessionIn: 'current-pane', liveTabs: 2, defaultAgent: 'codex' });
    expect(service.get()).toEqual(next);
  });

  it('enabledAgents is merged per agent', () => {
    const { service } = setup();
    service.set({ patch: { enabledAgents: { codex: false } } });
    expect(service.get().enabledAgents).toEqual({ 'claude-code': true, codex: false });
    service.set({ patch: { enabledAgents: { 'claude-code': false } } });
    expect(service.get().enabledAgents).toEqual({ 'claude-code': false, codex: false });
    service.set({ patch: { enabledAgents: {} } });
    expect(service.get().enabledAgents).toEqual({ 'claude-code': false, codex: false });
    service.set({ patch: { enabledAgents: { codex: true } } });
    expect(service.get().enabledAgents).toEqual({ 'claude-code': false, codex: true });
  });

  it('an undefined patch field never erases a stored value', () => {
    const { service } = setup();
    service.set({ patch: { liveTabs: 3, enabledAgents: { codex: false } } });
    const prefs = service.set({ patch: { liveTabs: undefined, enabledAgents: { codex: undefined } } } as never);
    expect(prefs.liveTabs).toBe(3);
    expect(prefs.enabledAgents.codex).toBe(false);
  });

  it('isAgentEnabled follows the stored preferences; the shell is always enabled', () => {
    const { service } = setup();
    expect(service.isAgentEnabled('claude-code')).toBe(true);
    service.set({ patch: { enabledAgents: { 'claude-code': false, codex: false } } });
    expect(service.isAgentEnabled('claude-code')).toBe(false);
    expect(service.isAgentEnabled('codex')).toBe(false);
    expect(service.isAgentEnabled('shell')).toBe(true);
  });

  it('merges valid stored fields over the defaults; invalid ones fall back and are logged without values', () => {
    const { service, db, logger } = setup();
    db!.preferences.set(WORKSPACE_PREFERENCE_KEY, {
      openSessionIn: 'current-pane',
      liveTabs: 99,
      defaultAgent: 'secret-agent',
      enabledAgents: { codex: false, 'claude-code': 'secret-value', gemini: true },
      somethingElse: 'other-secret',
    });
    expect(service.get()).toEqual({ ...DEFAULTS, openSessionIn: 'current-pane', enabledAgents: { 'claude-code': true, codex: false } });
    expect(logger.warn).toHaveBeenCalledWith('stored preference has invalid fields; defaults used for them', {
      key: WORKSPACE_PREFERENCE_KEY,
      invalidFields: ['liveTabs', 'defaultAgent', 'enabledAgents.claude-code'],
      unknownFields: 2,
    });
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/secret|somethingElse|gemini|99/);
  });

  it.each([[0], [1.5], [7], ['3']])('a stored liveTabs of %j falls back to the default', (liveTabs) => {
    const { service, db } = setup();
    db!.preferences.set(WORKSPACE_PREFERENCE_KEY, { liveTabs });
    expect(service.get().liveTabs).toBe(6);
  });

  it.each([[42], ['text'], [[true]], [null]])('a stored enabledAgents of %j falls back per agent to the defaults', (value) => {
    const { service, db, logger } = setup();
    db!.preferences.set(WORKSPACE_PREFERENCE_KEY, { enabledAgents: value, liveTabs: 4 });
    expect(service.get()).toEqual({ ...DEFAULTS, liveTabs: 4 });
    expect(logger.warn).toHaveBeenCalledWith('stored preference has invalid fields; defaults used for them', {
      key: WORKSPACE_PREFERENCE_KEY,
      invalidFields: ['enabledAgents'],
      unknownFields: 0,
    });
  });

  it.each([[42], ['text'], [[true]], [null]])('a stored non-object (%j) gives the defaults', (value) => {
    const { service, db, logger } = setup();
    db!.preferences.set(WORKSPACE_PREFERENCE_KEY, value);
    expect(service.get()).toEqual(DEFAULTS);
    expect(logger.warn).toHaveBeenCalledWith('stored preference is invalid; using defaults', { key: WORKSPACE_PREFERENCE_KEY });
  });

  it('a write after an invalid stored value keeps only valid fields', () => {
    const { service, db } = setup();
    db!.preferences.set(WORKSPACE_PREFERENCE_KEY, { liveTabs: 'x', junk: true, enabledAgents: { codex: false, other: 1 } });
    service.set({ patch: { defaultAgent: 'claude-code' } });
    expect(db!.preferences.get(WORKSPACE_PREFERENCE_KEY)?.value).toEqual({
      ...DEFAULTS,
      defaultAgent: 'claude-code',
      enabledAgents: { 'claude-code': true, codex: false },
    });
  });

  it('without a database: reads give the defaults (agents enabled), set fails with DATABASE_UNAVAILABLE', () => {
    const { service, broadcast } = setup({ database: null });
    expect(service.get()).toEqual(DEFAULTS);
    expect(service.isAgentEnabled('codex')).toBe(true);
    let error: unknown;
    try {
      service.set({ patch: { liveTabs: 2 } });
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
    expect(service.get()).toEqual(DEFAULTS);
    expect(logger.warn).toHaveBeenCalledWith('workspace preferences could not be read; using defaults', expect.anything());
  });

  it('a failing broadcast does not report a failure for a committed write', () => {
    const { service, broadcast, logger } = setup();
    broadcast.mockImplementation(() => {
      throw new Error('window gone');
    });
    expect(service.set({ patch: { liveTabs: 1 } }).liveTabs).toBe(1);
    expect(service.get().liveTabs).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith('workspace preferences broadcast failed', { error: 'Error' });
  });
});
