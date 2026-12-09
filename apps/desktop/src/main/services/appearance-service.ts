import { writeFile as fsWriteFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { AppearanceOverridesTarget, JsonValue, TermHubDatabase } from '@termhub/database';
import {
  BUILTIN_TERMINAL_THEMES,
  DEFAULT_TERMINAL_APPEARANCE,
  DEFAULT_TERMINAL_BEHAVIOR,
  findTerminalTheme,
  isBuiltinThemeId,
  MAX_CUSTOM_THEMES,
  TerminalAppearanceOverridesSchema,
  TerminalAppearanceSchema,
  TerminalBehaviorSchema,
  TerminalThemeSchema,
  type AppearanceState,
  type DeleteCustomThemeRequest,
  type ExportThemeRequest,
  type ExportThemeResult,
  type SaveCustomThemeRequest,
  type SetGlobalAppearanceRequest,
  type SetProjectAppearanceRequest,
  type SetSessionAppearanceRequest,
  type SetTerminalBehaviorRequest,
  type TerminalAppearance,
  type TerminalAppearanceOverrides,
  type TerminalBehavior,
  type TerminalTheme,
} from '@termhub/shared';
import type { z } from 'zod';
import type { Logger } from '../logger';
import {
  InvalidRequestError,
  ProjectNotFoundError,
  SessionRecordNotFoundError,
  ThemeBuiltinError,
  ThemeExistsError,
  ThemeLimitError,
  ThemeNotFoundError,
} from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

/** `preferences` keys (global scope). */
export const APPEARANCE_PREFERENCE_KEY = 'terminal.appearance';
export const BEHAVIOR_PREFERENCE_KEY = 'terminal.behavior';
export const CUSTOM_THEMES_PREFERENCE_KEY = 'terminal.customThemes';

/** Asks the user where to save (native dialog); null when cancelled. */
export type ChooseSavePath = (defaultFileName: string) => Promise<string | null>;

export interface AppearanceServiceDeps {
  database: DatabaseProvider;
  logger: Logger;
  /** Sends the full new state to every window, after each committed mutation. */
  broadcast: (state: AppearanceState) => void;
  /** Injectable for tests. */
  writeFile?: (filePath: string, content: string) => Promise<void>;
}

/**
 * Settings lot 2 — terminal appearance (Global / Project / Session) and
 * behavior (global). Only stores preferences: it never touches tmux, a
 * process, a terminal buffer or an agent. The renderer applies the state to
 * xterm options.
 *
 * Reading is lenient (a corrupted stored value falls back to the defaults,
 * per key where possible, and is logged WITHOUT its content); writing is
 * strict (every request is Zod-validated at the IPC boundary and checked
 * here against the existing themes and rows).
 */
export class AppearanceService {
  private readonly writeFile: (filePath: string, content: string) => Promise<void>;

  constructor(private readonly deps: AppearanceServiceDeps) {
    this.writeFile = deps.writeFile ?? ((filePath, content) => fsWriteFile(filePath, content, 'utf8'));
  }

  getState(): AppearanceState {
    return this.readState(this.db());
  }

  setGlobal(req: SetGlobalAppearanceRequest): AppearanceState {
    const db = this.db();
    const patch = definedOnly(req.patch);
    if (patch.themeId !== undefined) this.assertThemeExists(db, patch.themeId);
    const next: TerminalAppearance = { ...this.readGlobal(db), ...patch };
    db.preferences.set(APPEARANCE_PREFERENCE_KEY, toJson(next));
    return this.committed(db);
  }

  setBehavior(req: SetTerminalBehaviorRequest): AppearanceState {
    const db = this.db();
    const next: TerminalBehavior = { ...this.readBehavior(db), ...definedOnly(req.patch) };
    db.preferences.set(BEHAVIOR_PREFERENCE_KEY, toJson(next));
    return this.committed(db);
  }

  setProject(req: SetProjectAppearanceRequest): AppearanceState {
    const db = this.db();
    this.setOverrides(db, 'project', req.projectId, req.overrides);
    return this.committed(db);
  }

  setSession(req: SetSessionAppearanceRequest): AppearanceState {
    const db = this.db();
    this.setOverrides(db, 'session', req.sessionId, req.overrides);
    return this.committed(db);
  }

  saveTheme(req: SaveCustomThemeRequest): AppearanceState {
    const db = this.db();
    const { theme, replace } = req;
    if (isBuiltinThemeId(theme.id)) throw new ThemeBuiltinError();
    const themes = this.readCustomThemes(db);
    const index = themes.findIndex((t) => t.id === theme.id);
    if (index >= 0) {
      if (!replace) throw new ThemeExistsError();
      themes[index] = theme;
    } else {
      if (themes.length >= MAX_CUSTOM_THEMES) throw new ThemeLimitError(MAX_CUSTOM_THEMES);
      themes.push(theme);
    }
    db.preferences.set(CUSTOM_THEMES_PREFERENCE_KEY, toJson(themes));
    return this.committed(db);
  }

  /**
   * Deletes a custom theme; every reference (global, project and session
   * overrides) moves to the replacement in ONE transaction.
   */
  deleteTheme(req: DeleteCustomThemeRequest): AppearanceState {
    const db = this.db();
    const { themeId, replacementThemeId } = req;
    if (isBuiltinThemeId(themeId)) throw new ThemeBuiltinError();
    const themes = this.readCustomThemes(db);
    if (!themes.some((t) => t.id === themeId)) throw new ThemeNotFoundError();
    if (replacementThemeId === themeId) {
      throw new InvalidRequestError('The replacement theme must be a different theme.');
    }
    const remaining = themes.filter((t) => t.id !== themeId);
    if (!findTerminalTheme(replacementThemeId, remaining)) throw new ThemeNotFoundError();

    db.transaction(() => {
      db.preferences.set(CUSTOM_THEMES_PREFERENCE_KEY, toJson(remaining));
      const global = this.readGlobal(db);
      if (global.themeId === themeId) {
        db.preferences.set(APPEARANCE_PREFERENCE_KEY, toJson({ ...global, themeId: replacementThemeId }));
      }
      for (const target of ['project', 'session'] as const) {
        for (const [id, overrides] of Object.entries(this.readOverrides(db, target))) {
          if (overrides.themeId !== themeId) continue;
          db.appearanceOverrides.set(target, id, toJson({ ...overrides, themeId: replacementThemeId }));
        }
      }
    });
    return this.committed(db);
  }

  /**
   * Writes a theme (built-in or custom, looked up here) to a file the user
   * chooses. Only the base name of the file is returned. A built-in theme can
   * be exported even when the database is unavailable.
   */
  async exportTheme(req: ExportThemeRequest, chooseSavePath: ChooseSavePath): Promise<ExportThemeResult> {
    const theme = BUILTIN_TERMINAL_THEMES.find((t) => t.id === req.themeId) ??
      this.readCustomThemes(this.db()).find((t) => t.id === req.themeId);
    if (!theme) throw new ThemeNotFoundError();
    const filePath = await chooseSavePath(`${theme.id}.json`);
    if (filePath === null) return { saved: false };
    await this.writeFile(filePath, `${JSON.stringify(theme, null, 2)}\n`);
    return { saved: true, fileName: basename(filePath) };
  }

  // -------------------------------------------------------------------------

  private db(): TermHubDatabase {
    return requireDatabase(this.deps.database);
  }

  /** Reads the state after a committed write and broadcasts it. */
  private committed(db: TermHubDatabase): AppearanceState {
    const state = this.readState(db);
    try {
      this.deps.broadcast(state);
    } catch (err) {
      // The write is committed: a failed notification must not report a failure.
      this.deps.logger.warn('appearance broadcast failed', { error: err instanceof Error ? err.name : typeof err });
    }
    return state;
  }

  private readState(db: TermHubDatabase): AppearanceState {
    return {
      global: this.readGlobal(db),
      behavior: this.readBehavior(db),
      customThemes: this.readCustomThemes(db),
      projectOverrides: this.readOverrides(db, 'project'),
      sessionOverrides: this.readOverrides(db, 'session'),
    };
  }

  private readGlobal(db: TermHubDatabase): TerminalAppearance {
    return this.readMerged(db, APPEARANCE_PREFERENCE_KEY, TerminalAppearanceSchema, DEFAULT_TERMINAL_APPEARANCE);
  }

  private readBehavior(db: TermHubDatabase): TerminalBehavior {
    return this.readMerged(db, BEHAVIOR_PREFERENCE_KEY, TerminalBehaviorSchema, DEFAULT_TERMINAL_BEHAVIOR);
  }

  /** Valid keys of the stored object over the defaults; anything else is dropped (logged without values). */
  private readMerged<T extends Record<string, unknown>>(
    db: TermHubDatabase,
    key: string,
    schema: { readonly shape: Readonly<Record<string, z.ZodType>> },
    defaults: T,
  ): T {
    const entry = db.preferences.get(key);
    if (!entry) return { ...defaults };
    const stored = entry.value;
    if (!isPlainObject(stored)) {
      this.deps.logger.warn('stored preference is invalid; using defaults', { key });
      return { ...defaults };
    }
    const result: Record<string, unknown> = { ...defaults };
    // Known field names only are logged (an unknown name is only counted).
    const invalidFields: string[] = [];
    let unknownFields = 0;
    for (const [name, value] of Object.entries(stored)) {
      const field = Object.prototype.hasOwnProperty.call(defaults, name) ? schema.shape[name] : undefined;
      if (!field) {
        unknownFields += 1;
        continue;
      }
      const parsed = field.safeParse(value);
      if (parsed.success) result[name] = parsed.data;
      else invalidFields.push(name);
    }
    if (invalidFields.length > 0 || unknownFields > 0) {
      this.deps.logger.warn('stored preference has invalid fields; defaults used for them', {
        key,
        invalidFields,
        unknownFields,
      });
    }
    return result as T;
  }

  private readCustomThemes(db: TermHubDatabase): TerminalTheme[] {
    const entry = db.preferences.get(CUSTOM_THEMES_PREFERENCE_KEY);
    if (!entry) return [];
    if (!Array.isArray(entry.value)) {
      this.deps.logger.warn('stored custom themes are invalid; ignored', { key: CUSTOM_THEMES_PREFERENCE_KEY });
      return [];
    }
    const themes: TerminalTheme[] = [];
    let dropped = 0;
    for (const raw of entry.value) {
      const parsed = TerminalThemeSchema.safeParse(raw);
      // A built-in id or a duplicate cannot be addressed: dropped too.
      if (!parsed.success || isBuiltinThemeId(parsed.data.id) || themes.some((t) => t.id === parsed.data.id)) {
        dropped += 1;
        continue;
      }
      themes.push(parsed.data);
    }
    if (dropped > 0) this.deps.logger.warn('invalid stored custom themes ignored', { count: dropped });
    return themes;
  }

  /** Valid, non-empty overrides by row id; invalid stored values are ignored (logged without content). */
  private readOverrides(
    db: TermHubDatabase,
    target: AppearanceOverridesTarget,
  ): Record<string, TerminalAppearanceOverrides> {
    const result: Record<string, TerminalAppearanceOverrides> = {};
    for (const entry of db.appearanceOverrides.list(target)) {
      const parsed = entry.unreadable ? null : TerminalAppearanceOverridesSchema.safeParse(entry.value);
      if (!parsed?.success) {
        this.deps.logger.warn('invalid stored appearance overrides ignored', { target, id: entry.id });
        continue;
      }
      if (Object.keys(parsed.data).length > 0) result[entry.id] = parsed.data;
    }
    return result;
  }

  private setOverrides(
    db: TermHubDatabase,
    target: AppearanceOverridesTarget,
    id: string,
    overrides: TerminalAppearanceOverrides,
  ): void {
    const value = definedOnly(overrides);
    if (value.themeId !== undefined) this.assertThemeExists(db, value.themeId);
    db.transaction(() => {
      // Only a READABLE row is written (an unreadable one is invisible).
      const exists = target === 'project' ? db.projects.get(id) !== undefined : db.sessions.getById(id) !== null;
      if (!exists) throw target === 'project' ? new ProjectNotFoundError() : new SessionRecordNotFoundError();
      // `{}` = inherit everything: stored as SQL NULL.
      db.appearanceOverrides.set(target, id, Object.keys(value).length > 0 ? toJson(value) : null);
    });
  }

  private assertThemeExists(db: TermHubDatabase, themeId: string): void {
    if (!findTerminalTheme(themeId, this.readCustomThemes(db))) throw new ThemeNotFoundError();
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Drops keys whose value is `undefined` (structured clone keeps them; they must not erase a stored value). */
function definedOnly<T extends Record<string, unknown>>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}

function toJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}
