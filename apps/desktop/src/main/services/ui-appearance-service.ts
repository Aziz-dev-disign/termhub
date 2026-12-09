import type { JsonValue } from '@termhub/database';
import {
  DEFAULT_UI_APPEARANCE,
  UiAppearanceSchema,
  type SetUiAppearanceRequest,
  type UiAppearance,
  type UiAppearanceState,
} from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import { requireDatabase, type DatabaseProvider } from './project-service';
import type { SystemTheme } from './system-theme';

/** `preferences` key of the application appearance (global scope). */
export const UI_APPEARANCE_PREFERENCE_KEY = 'ui.appearance';

/**
 * Native window background per resolved theme: what shows before the page
 * paints and while it resizes. Must match the renderer's `--th-bg` of each
 * theme (renderer/src/styles/globals.css).
 */
export const WINDOW_BACKGROUND: Readonly<Record<UiAppearanceState['resolvedTheme'], string>> = Object.freeze({
  dark: '#171719',
  light: '#F7F7F8',
});

export interface UiAppearanceServiceDeps {
  database: DatabaseProvider;
  logger: Logger;
  /** The app's view of the macOS appearance (Electron nativeTheme, or the test fake). */
  systemTheme: SystemTheme;
  /** Sets the native background color of every open window. */
  setWindowBackground: (color: string) => void;
  /** Sends the full new state to every window. */
  broadcast: (state: UiAppearanceState) => void;
}

/**
 * Settings lot 4 — appearance of the TermHub interface.
 *
 * - Stored in `preferences` under `ui.appearance`. Reading is lenient: each
 *   valid stored field is merged over the defaults; an invalid value falls
 *   back to its default and is logged WITHOUT its content. No database:
 *   reads give the defaults, `set` fails with DATABASE_UNAVAILABLE.
 * - Every applied change sets the app's `nativeTheme.themeSource` (native
 *   dialogs, menus, title bar) and the windows' background, then broadcasts
 *   `ui-appearance:changed`. While the theme is 'system', a macOS switch is
 *   broadcast as well.
 * - Never touches tmux, a process, a terminal or its theme.
 */
export class UiAppearanceService {
  private lastResolved: UiAppearanceState['resolvedTheme'] | null = null;
  private applying = false;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly deps: UiAppearanceServiceDeps) {}

  /** Applies the stored appearance to native UI and follows macOS. Call once, before the first window. */
  start(): void {
    if (this.unsubscribe) return;
    this.apply(this.getAppearance());
    this.unsubscribe = this.deps.systemTheme.onUpdated(() => this.onSystemUpdated());
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  getState(): UiAppearanceState {
    const appearance = this.getAppearance();
    return { appearance, resolvedTheme: this.resolve(appearance) };
  }

  /** Background color for a new window (the defaults' when the database is unavailable). */
  windowBackground(): string {
    return WINDOW_BACKGROUND[this.getState().resolvedTheme];
  }

  /** Current appearance; the defaults when the database is unavailable or unreadable. */
  getAppearance(): UiAppearance {
    const db = this.deps.database.database;
    if (!db) return { ...DEFAULT_UI_APPEARANCE };
    let stored: unknown;
    try {
      stored = db.preferences.get(UI_APPEARANCE_PREFERENCE_KEY)?.value;
    } catch (err) {
      this.deps.logger.warn('ui appearance could not be read; using defaults', { error: describeError(err) });
      return { ...DEFAULT_UI_APPEARANCE };
    }
    return this.mergeOverDefaults(stored);
  }

  set(req: SetUiAppearanceRequest): UiAppearanceState {
    const db = requireDatabase(this.deps.database);
    const next: UiAppearance = { ...this.getAppearance(), ...definedOnly(req.patch) };
    db.preferences.set(UI_APPEARANCE_PREFERENCE_KEY, next as unknown as JsonValue);
    const state = this.apply(next);
    this.safeBroadcast(state);
    return state;
  }

  // -------------------------------------------------------------------------

  /** Native side of an appearance: theme source, then window background. */
  private apply(appearance: UiAppearance): UiAppearanceState {
    this.applying = true;
    try {
      this.deps.systemTheme.setThemeSource(appearance.theme);
    } catch (err) {
      this.deps.logger.warn('native theme source could not be set', { error: describeError(err) });
    } finally {
      this.applying = false;
    }
    const resolvedTheme = this.resolve(appearance);
    this.lastResolved = resolvedTheme;
    try {
      this.deps.setWindowBackground(WINDOW_BACKGROUND[resolvedTheme]);
    } catch (err) {
      this.deps.logger.warn('window background could not be set', { error: describeError(err) });
    }
    return { appearance, resolvedTheme };
  }

  private onSystemUpdated(): void {
    // `updated` also fires for our own themeSource change: `set` broadcasts that one.
    if (this.applying) return;
    const appearance = this.getAppearance();
    if (appearance.theme !== 'system') return;
    const resolvedTheme = this.resolve(appearance);
    if (resolvedTheme === this.lastResolved) return;
    this.safeBroadcast(this.apply(appearance));
  }

  private resolve(appearance: UiAppearance): UiAppearanceState['resolvedTheme'] {
    if (appearance.theme !== 'system') return appearance.theme;
    try {
      return this.deps.systemTheme.shouldUseDarkColors() ? 'dark' : 'light';
    } catch {
      return 'dark';
    }
  }

  private safeBroadcast(state: UiAppearanceState): void {
    try {
      this.deps.broadcast(state);
    } catch (err) {
      // The change is applied: a failed notification must not report a failure.
      this.deps.logger.warn('ui appearance broadcast failed', { error: err instanceof Error ? err.name : typeof err });
    }
  }

  private mergeOverDefaults(stored: unknown): UiAppearance {
    const result: UiAppearance = { ...DEFAULT_UI_APPEARANCE };
    if (stored === undefined) return result;
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
      this.deps.logger.warn('stored preference is invalid; using defaults', { key: UI_APPEARANCE_PREFERENCE_KEY });
      return result;
    }
    const shape = UiAppearanceSchema.shape;
    // Known field names only are logged (an unknown name is only counted); never values.
    const invalidFields: string[] = [];
    let unknownFields = 0;
    const assign = <K extends keyof UiAppearance>(name: K, value: unknown): boolean => {
      const parsed = shape[name].safeParse(value);
      if (!parsed.success) return false;
      result[name] = parsed.data as UiAppearance[K];
      return true;
    };
    for (const [name, value] of Object.entries(stored)) {
      if (!isAppearanceField(name)) {
        unknownFields += 1;
        continue;
      }
      if (!assign(name, value)) invalidFields.push(name);
    }
    if (invalidFields.length > 0 || unknownFields > 0) {
      this.deps.logger.warn('stored preference has invalid fields; defaults used for them', {
        key: UI_APPEARANCE_PREFERENCE_KEY,
        invalidFields,
        unknownFields,
      });
    }
    return result;
  }
}

function isAppearanceField(name: string): name is keyof UiAppearance {
  return Object.prototype.hasOwnProperty.call(DEFAULT_UI_APPEARANCE, name);
}

/** Drops keys whose value is `undefined` (they must not erase a stored value). */
function definedOnly<T extends Record<string, unknown>>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}
