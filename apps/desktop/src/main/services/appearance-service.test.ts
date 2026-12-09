import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type TermHubDatabase } from '@termhub/database';
import {
  BUILTIN_TERMINAL_THEMES,
  DEFAULT_TERMINAL_APPEARANCE,
  DEFAULT_TERMINAL_BEHAVIOR,
  MAX_CUSTOM_THEMES,
  TerminalThemeSchema,
  type AppearanceState,
  type TerminalTheme,
} from '@termhub/shared';
import type { Logger } from '../logger';
import {
  APPEARANCE_PREFERENCE_KEY,
  AppearanceService,
  BEHAVIOR_PREFERENCE_KEY,
  CUSTOM_THEMES_PREFERENCE_KEY,
} from './appearance-service';
import { toIpcFailure } from '../ipc/error-mapping';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';
const S2 = '44444444-4444-4444-8444-444444444444';
const MISSING = '55555555-5555-4555-8555-555555555555';

const tmpDirs: string[] = [];
const dbs: TermHubDatabase[] = [];

afterEach(() => {
  while (dbs.length > 0) dbs.pop()?.close();
  while (tmpDirs.length > 0) rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'termhub-appearance-'));
  tmpDirs.push(dir);
  return dir;
}

function customTheme(id: string, name = `Theme ${id}`): TerminalTheme {
  const base = BUILTIN_TERMINAL_THEMES[1] as TerminalTheme;
  return { ...base, id, name, colors: { ...base.colors, ansi: [...base.colors.ansi] } };
}

function setup(options: { database?: TermHubDatabase | null } = {}) {
  let db: TermHubDatabase | null;
  if (options.database !== undefined) {
    db = options.database;
  } else {
    db = openDatabase({ filePath: join(tmpDir(), 'termhub.db'), migrationsFolder: MIGRATIONS });
    dbs.push(db);
    db.projects.create({ id: P1, name: 'One', path: '/tmp/one' });
    db.projects.create({ id: P2, name: 'Two', path: '/tmp/two' });
    for (const id of [S1, S2]) {
      db.sessions.create({
        id,
        projectId: P1,
        name: id,
        agentType: 'shell',
        workingDirectory: '/tmp/one',
        tmuxSessionName: `termhub_${id}`,
        status: 'detached',
        startupConfig: null,
      });
    }
  }
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const broadcast = vi.fn<(state: AppearanceState) => void>();
  const writeFile = vi.fn(async (_path: string, _content: string) => undefined);
  const service = new AppearanceService({ database: { database: db }, logger, broadcast, writeFile });
  return { db: db as TermHubDatabase, service, logger, broadcast, writeFile };
}

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    const result = toIpcFailure(err);
    return result.ok ? undefined : result.error.code;
  }
  return undefined;
}

async function asyncCode(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
  } catch (err) {
    const result = toIpcFailure(err);
    return result.ok ? undefined : result.error.code;
  }
  return undefined;
}

describe('AppearanceService: reading', () => {
  it('defaults when nothing is stored (existing users see no change)', () => {
    const { service, broadcast } = setup();
    expect(service.getState()).toEqual({
      global: DEFAULT_TERMINAL_APPEARANCE,
      behavior: DEFAULT_TERMINAL_BEHAVIOR,
      customThemes: [],
      projectOverrides: {},
      sessionOverrides: {},
    });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('merges valid stored keys over the defaults; invalid / unknown keys dropped and logged without values', () => {
    const { db, service, logger } = setup();
    db.preferences.set(APPEARANCE_PREFERENCE_KEY, { fontSize: 16, lineHeight: 99, cursorStyle: 'SECRET-VALUE', bogus: 'x' });
    db.preferences.set(BEHAVIOR_PREFERENCE_KEY, { scrollback: 5000, copyOnSelection: 'yes' });
    const state = service.getState();
    expect(state.global).toEqual({ ...DEFAULT_TERMINAL_APPEARANCE, fontSize: 16 });
    expect(state.behavior).toEqual({ ...DEFAULT_TERMINAL_BEHAVIOR, scrollback: 5000 });
    const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(logged).toContain('lineHeight');
    expect(logged).not.toContain('SECRET-VALUE');
    expect(logged).not.toContain('bogus');
  });

  it('a stored value that is not an object falls back to the defaults', () => {
    const { db, service } = setup();
    db.preferences.set(APPEARANCE_PREFERENCE_KEY, 'dark');
    db.preferences.set(BEHAVIOR_PREFERENCE_KEY, [1, 2]);
    db.preferences.set(CUSTOM_THEMES_PREFERENCE_KEY, { not: 'an array' });
    expect(service.getState()).toMatchObject({
      global: DEFAULT_TERMINAL_APPEARANCE,
      behavior: DEFAULT_TERMINAL_BEHAVIOR,
      customThemes: [],
    });
  });

  it('invalid custom themes are dropped individually (also built-in ids and duplicates), without logging content', () => {
    const { db, service, logger } = setup();
    const good = customTheme('mine');
    db.preferences.set(CUSTOM_THEMES_PREFERENCE_KEY, [
      good,
      { ...customTheme('evil'), colors: { background: 'url(javascript:SECRET)' } },
      customTheme('nord'),
      customTheme('mine', 'Duplicate'),
      { ...customTheme('extra'), command: 'rm -rf' },
    ] as never);
    expect(service.getState().customThemes).toEqual([good]);
    const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(logged).toContain('"count":4');
    expect(logged).not.toContain('SECRET');
  });

  it('invalid stored overrides are ignored ({}), logged without the value; empty ones are omitted', () => {
    const { db, service, logger } = setup();
    db.appearanceOverrides.set('project', P1, { fontSize: 99, note: 'SECRET' });
    db.appearanceOverrides.set('project', P2, {});
    db.appearanceOverrides.set('session', S1, { cursorStyle: 'bar' });
    const state = service.getState();
    expect(state.projectOverrides).toEqual({});
    expect(state.sessionOverrides).toEqual({ [S1]: { cursorStyle: 'bar' } });
    const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(logged).toContain(P1);
    expect(logged).not.toContain('SECRET');
  });

  it('database unavailable -> DATABASE_UNAVAILABLE for reads and writes', async () => {
    const { service } = setup({ database: null });
    expect(code(() => service.getState())).toBe('DATABASE_UNAVAILABLE');
    expect(code(() => service.setGlobal({ patch: { fontSize: 14 } }))).toBe('DATABASE_UNAVAILABLE');
    expect(code(() => service.setBehavior({ patch: { scrollback: 2000 } }))).toBe('DATABASE_UNAVAILABLE');
    expect(code(() => service.setProject({ projectId: P1, overrides: {} }))).toBe('DATABASE_UNAVAILABLE');
    expect(code(() => service.setSession({ sessionId: S1, overrides: {} }))).toBe('DATABASE_UNAVAILABLE');
    expect(code(() => service.saveTheme({ theme: customTheme('mine'), replace: false }))).toBe('DATABASE_UNAVAILABLE');
    expect(code(() => service.deleteTheme({ themeId: 'mine', replacementThemeId: 'termhub' }))).toBe(
      'DATABASE_UNAVAILABLE',
    );
    expect(await asyncCode(() => service.exportTheme({ themeId: 'mine' }, async () => '/x/mine.json'))).toBe(
      'DATABASE_UNAVAILABLE',
    );
  });
});

describe('AppearanceService: global and behavior', () => {
  it('setGlobal merges the patch, persists, returns and broadcasts the full state', () => {
    const { db, service, broadcast } = setup();
    const state = service.setGlobal({ patch: { fontSize: 15, themeId: 'dracula' } });
    expect(state.global).toEqual({ ...DEFAULT_TERMINAL_APPEARANCE, fontSize: 15, themeId: 'dracula' });
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledWith(state);
    service.setGlobal({ patch: { cursorBlink: false } });
    expect(db.preferences.get(APPEARANCE_PREFERENCE_KEY)?.value).toEqual({
      ...DEFAULT_TERMINAL_APPEARANCE,
      fontSize: 15,
      themeId: 'dracula',
      cursorBlink: false,
    });
  });

  it('an undefined key in a patch never erases a stored value', () => {
    const { service } = setup();
    service.setGlobal({ patch: { fontSize: 15 } });
    expect(service.setGlobal({ patch: { fontSize: undefined, cursorBlink: false } }).global.fontSize).toBe(15);
  });

  it('setGlobal with an unknown themeId -> THEME_NOT_FOUND, nothing written or broadcast', () => {
    const { db, service, broadcast } = setup();
    expect(code(() => service.setGlobal({ patch: { themeId: 'nope', fontSize: 20 } }))).toBe('THEME_NOT_FOUND');
    expect(db.preferences.get(APPEARANCE_PREFERENCE_KEY)).toBeUndefined();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('setGlobal accepts a custom theme id', () => {
    const { service } = setup();
    service.saveTheme({ theme: customTheme('mine'), replace: false });
    expect(service.setGlobal({ patch: { themeId: 'mine' } }).global.themeId).toBe('mine');
  });

  it('setBehavior merges and persists', () => {
    const { db, service, broadcast } = setup();
    const state = service.setBehavior({ patch: { copyOnSelection: true, scrollback: 2000 } });
    expect(state.behavior).toEqual({ ...DEFAULT_TERMINAL_BEHAVIOR, copyOnSelection: true, scrollback: 2000 });
    expect(db.preferences.get(BEHAVIOR_PREFERENCE_KEY)?.value).toEqual(state.behavior);
    expect(broadcast).toHaveBeenCalledWith(state);
  });

  it('a failing broadcast does not turn a committed write into a failure', () => {
    const { service, broadcast, logger } = setup();
    broadcast.mockImplementation(() => {
      throw new Error('window gone');
    });
    expect(service.setBehavior({ patch: { optionAsMeta: false } }).behavior.optionAsMeta).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('AppearanceService: project / session overrides', () => {
  it('replaces overrides; {} clears (stored as SQL NULL); resolved per row', () => {
    const { db, service, broadcast } = setup();
    let state = service.setProject({ projectId: P1, overrides: { themeId: 'nord', fontSize: 14 } });
    expect(state.projectOverrides).toEqual({ [P1]: { themeId: 'nord', fontSize: 14 } });
    state = service.setSession({ sessionId: S2, overrides: { cursorStyle: 'underline' } });
    expect(state.sessionOverrides).toEqual({ [S2]: { cursorStyle: 'underline' } });
    // Replace (not merge).
    state = service.setProject({ projectId: P1, overrides: { lineHeight: 1.5 } });
    expect(state.projectOverrides).toEqual({ [P1]: { lineHeight: 1.5 } });
    state = service.setProject({ projectId: P1, overrides: {} });
    expect(state.projectOverrides).toEqual({});
    expect(db.appearanceOverrides.get('project', P1)).toEqual({ value: null, unreadable: false });
    expect(broadcast).toHaveBeenCalledTimes(4);
  });

  it('missing rows -> PROJECT_NOT_FOUND / SESSION_RECORD_NOT_FOUND', () => {
    const { service, broadcast } = setup();
    expect(code(() => service.setProject({ projectId: MISSING, overrides: { fontSize: 12 } }))).toBe('PROJECT_NOT_FOUND');
    expect(code(() => service.setSession({ sessionId: MISSING, overrides: { fontSize: 12 } }))).toBe(
      'SESSION_RECORD_NOT_FOUND',
    );
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('unknown themeId -> THEME_NOT_FOUND, nothing written', () => {
    const { db, service } = setup();
    expect(code(() => service.setSession({ sessionId: S1, overrides: { themeId: 'nope' } }))).toBe('THEME_NOT_FOUND');
    expect(db.appearanceOverrides.list('session')).toEqual([]);
  });

  it('deleting the session / project row removes its overrides from the state', () => {
    const { db, service } = setup();
    service.setSession({ sessionId: S1, overrides: { fontSize: 20 } });
    service.setProject({ projectId: P2, overrides: { fontSize: 20 } });
    db.sessions.delete(S1);
    db.projects.delete(P2);
    expect(service.getState()).toMatchObject({ projectOverrides: {}, sessionOverrides: {} });
  });
});

describe('AppearanceService: custom themes', () => {
  it('saveTheme creates, refuses a silent overwrite, replaces only when explicit', () => {
    const { service } = setup();
    const theme = customTheme('mine');
    expect(service.saveTheme({ theme, replace: false }).customThemes).toEqual([theme]);
    expect(code(() => service.saveTheme({ theme: { ...theme, name: 'Changed' }, replace: false }))).toBe('THEME_EXISTS');
    expect(service.getState().customThemes[0]?.name).toBe(theme.name);
    const edited = service.saveTheme({ theme: { ...theme, name: 'Changed' }, replace: true });
    expect(edited.customThemes).toEqual([{ ...theme, name: 'Changed' }]);
  });

  it('saveTheme refuses built-in ids even with replace', () => {
    const { service } = setup();
    for (const replace of [false, true]) {
      expect(code(() => service.saveTheme({ theme: customTheme('termhub'), replace }))).toBe('THEME_BUILTIN');
    }
    expect(service.getState().customThemes).toEqual([]);
  });

  it('saveTheme -> THEME_LIMIT past MAX_CUSTOM_THEMES (a replace is still allowed)', () => {
    const { db, service } = setup();
    db.preferences.set(
      CUSTOM_THEMES_PREFERENCE_KEY,
      Array.from({ length: MAX_CUSTOM_THEMES }, (_, i) => customTheme(`t${i}`)) as never,
    );
    expect(code(() => service.saveTheme({ theme: customTheme('one-more'), replace: false }))).toBe('THEME_LIMIT');
    expect(service.saveTheme({ theme: customTheme('t0', 'Edited'), replace: true }).customThemes).toHaveLength(
      MAX_CUSTOM_THEMES,
    );
  });

  it('deleteTheme moves every reference (global, projects, sessions) to the replacement', () => {
    const { db, service, broadcast } = setup();
    service.saveTheme({ theme: customTheme('mine'), replace: false });
    service.saveTheme({ theme: customTheme('other'), replace: false });
    service.setGlobal({ patch: { themeId: 'mine', fontSize: 16 } });
    service.setProject({ projectId: P1, overrides: { themeId: 'mine', fontSize: 12 } });
    service.setProject({ projectId: P2, overrides: { themeId: 'dracula' } });
    service.setSession({ sessionId: S1, overrides: { themeId: 'mine' } });
    service.setSession({ sessionId: S2, overrides: { cursorBlink: false } });
    broadcast.mockClear();

    const state = service.deleteTheme({ themeId: 'mine', replacementThemeId: 'other' });
    expect(state.customThemes.map((t) => t.id)).toEqual(['other']);
    expect(state.global).toMatchObject({ themeId: 'other', fontSize: 16 });
    expect(state.projectOverrides).toEqual({ [P1]: { themeId: 'other', fontSize: 12 }, [P2]: { themeId: 'dracula' } });
    expect(state.sessionOverrides).toEqual({ [S1]: { themeId: 'other' }, [S2]: { cursorBlink: false } });
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(db.appearanceOverrides.get('session', S1)?.value).toEqual({ themeId: 'other' });
  });

  it('deleteTheme is atomic: a failure midway rolls everything back', () => {
    const { db, service, broadcast } = setup();
    service.saveTheme({ theme: customTheme('mine'), replace: false });
    service.setGlobal({ patch: { themeId: 'mine' } });
    service.setProject({ projectId: P1, overrides: { themeId: 'mine' } });
    service.setSession({ sessionId: S1, overrides: { themeId: 'mine' } });
    const before = service.getState();
    broadcast.mockClear();
    const realSet = db.appearanceOverrides.set.bind(db.appearanceOverrides);
    vi.spyOn(db.appearanceOverrides, 'set').mockImplementation((target, id, value) => {
      if (target === 'session') throw new Error('disk full');
      return realSet(target, id, value);
    });
    expect(code(() => service.deleteTheme({ themeId: 'mine', replacementThemeId: 'termhub' }))).toBe('INTERNAL_ERROR');
    vi.mocked(db.appearanceOverrides.set).mockRestore();
    expect(service.getState()).toEqual(before);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('deleteTheme refusals: built-in, unknown, same replacement, unknown replacement', () => {
    const { service, broadcast } = setup();
    service.saveTheme({ theme: customTheme('mine'), replace: false });
    broadcast.mockClear();
    expect(code(() => service.deleteTheme({ themeId: 'termhub', replacementThemeId: 'nord' }))).toBe('THEME_BUILTIN');
    expect(code(() => service.deleteTheme({ themeId: 'nope', replacementThemeId: 'nord' }))).toBe('THEME_NOT_FOUND');
    expect(code(() => service.deleteTheme({ themeId: 'mine', replacementThemeId: 'mine' }))).toBe('VALIDATION_ERROR');
    expect(code(() => service.deleteTheme({ themeId: 'mine', replacementThemeId: 'nope' }))).toBe('THEME_NOT_FOUND');
    expect(service.getState().customThemes.map((t) => t.id)).toEqual(['mine']);
    expect(broadcast).not.toHaveBeenCalled();
  });
});

describe('AppearanceService: exportTheme', () => {
  it('writes the theme (pretty JSON + newline) to the chosen path, returns the base name only', async () => {
    const { service, writeFile } = setup();
    const choose = vi.fn(async (_name: string) => '/Users/someone/Desktop/nord.json');
    await expect(service.exportTheme({ themeId: 'nord' }, choose)).resolves.toEqual({ saved: true, fileName: 'nord.json' });
    expect(choose).toHaveBeenCalledWith('nord.json');
    const nord = BUILTIN_TERMINAL_THEMES.find((t) => t.id === 'nord');
    expect(writeFile).toHaveBeenCalledWith('/Users/someone/Desktop/nord.json', `${JSON.stringify(nord, null, 2)}\n`);
  });

  it('exports a custom theme; the file is a valid importable theme', async () => {
    const dir = tmpDir();
    const { db } = setup();
    const service = new AppearanceService({
      database: { database: db },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      broadcast: vi.fn(),
    });
    service.saveTheme({ theme: customTheme('mine'), replace: false });
    const target = join(dir, 'out.json');
    await expect(service.exportTheme({ themeId: 'mine' }, async () => target)).resolves.toEqual({
      saved: true,
      fileName: 'out.json',
    });
    const parsed = TerminalThemeSchema.parse(JSON.parse(readFileSync(target, 'utf8')));
    expect(parsed).toEqual(customTheme('mine'));
  });

  it('cancelled -> { saved: false }, nothing written', async () => {
    const { service, writeFile } = setup();
    await expect(service.exportTheme({ themeId: 'termhub' }, async () => null)).resolves.toEqual({ saved: false });
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('unknown theme -> THEME_NOT_FOUND before any dialog', async () => {
    const { service } = setup();
    const choose = vi.fn(async () => '/x.json');
    expect(await asyncCode(() => service.exportTheme({ themeId: 'nope' }, choose))).toBe('THEME_NOT_FOUND');
    expect(choose).not.toHaveBeenCalled();
  });

  it('a built-in theme can be exported without a database', async () => {
    const { service } = setup({ database: null });
    await expect(service.exportTheme({ themeId: 'dracula' }, async () => '/x/d.json')).resolves.toEqual({
      saved: true,
      fileName: 'd.json',
    });
  });
});
