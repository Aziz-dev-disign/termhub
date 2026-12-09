import type { JsonValue } from '@termhub/database';
import {
  DEFAULT_GENERAL_PREFERENCES,
  GeneralPreferencesSchema,
  type GeneralPreferences,
  type GeneralState,
  type LoginItemStatus,
  type SetGeneralPreferencesRequest,
  type SetLaunchAtLoginRequest,
} from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import { LoginItemFailedError, LoginItemUnsupportedError } from './errors';
import { toLoginItemStatus, type LoginItemSupport } from './login-item';
import { requireDatabase, type DatabaseProvider } from './project-service';

/** `preferences` key of the General preferences (global scope). */
export const GENERAL_PREFERENCE_KEY = 'general.preferences';

export interface GeneralServiceDeps {
  database: DatabaseProvider;
  logger: Logger;
  /** Sends the full new state to every window, after each successful mutation. */
  broadcast: (state: GeneralState) => void;
  /** The macOS login item backend, or why it is not offered (see resolveLoginItemSupport). */
  loginItem: LoginItemSupport;
}

/**
 * Settings lot 3 — General preferences and launch at login.
 *
 * - Preferences live in `preferences` under `general.preferences`. Reading is
 *   lenient: each valid stored field is merged over the defaults; an invalid
 *   value falls back to its default and is logged WITHOUT its content. When
 *   the database is unavailable, reads return the defaults (quit and restore
 *   keep working); mutations fail with DATABASE_UNAVAILABLE.
 * - Launch at login is never stored: the macOS login item is read again on
 *   every getState. Development builds report `unsupported` and never
 *   register anything.
 * - Nothing here touches tmux, a process or a terminal.
 */
export class GeneralService {
  constructor(private readonly deps: GeneralServiceDeps) {}

  getState(): GeneralState {
    return { preferences: this.getPreferences(), loginItem: this.readLoginItem() };
  }

  /** Current preferences; the defaults when the database is unavailable or unreadable. */
  getPreferences(): GeneralPreferences {
    const db = this.deps.database.database;
    if (!db) return { ...DEFAULT_GENERAL_PREFERENCES };
    let stored: unknown;
    try {
      stored = db.preferences.get(GENERAL_PREFERENCE_KEY)?.value;
    } catch (err) {
      this.deps.logger.warn('general preferences could not be read; using defaults', { error: describeError(err) });
      return { ...DEFAULT_GENERAL_PREFERENCES };
    }
    return this.mergeOverDefaults(stored);
  }

  setPreferences(req: SetGeneralPreferencesRequest): GeneralState {
    const db = requireDatabase(this.deps.database);
    const next: GeneralPreferences = { ...this.getPreferences(), ...definedOnly(req.patch) };
    db.preferences.set(GENERAL_PREFERENCE_KEY, next as unknown as JsonValue);
    return this.committed();
  }

  /**
   * Registers / unregisters TermHub as a macOS login item, then reads the
   * system state back: a change macOS did not apply is reported as
   * LOGIN_ITEM_FAILED (never as a success).
   */
  setLaunchAtLogin(req: SetLaunchAtLoginRequest): GeneralState {
    const support = this.deps.loginItem;
    if (!support.supported) throw new LoginItemUnsupportedError(support.reason);
    try {
      support.backend.write(req.enabled);
    } catch (err) {
      this.deps.logger.warn('login item change refused', { enabled: req.enabled, error: describeError(err) });
      throw new LoginItemFailedError(err instanceof Error ? err.message : undefined);
    }
    const status = this.readLoginItem();
    if (!status.supported || status.enabled !== req.enabled) {
      this.deps.logger.warn('login item change not applied', { enabled: req.enabled });
      // The visible state may still have changed: windows are told anyway.
      this.committed();
      throw new LoginItemFailedError();
    }
    return this.committed();
  }

  // -------------------------------------------------------------------------

  private readLoginItem(): LoginItemStatus {
    const support = this.deps.loginItem;
    if (!support.supported) return { supported: false, reason: support.reason };
    try {
      return toLoginItemStatus(support.backend.read());
    } catch (err) {
      this.deps.logger.warn('login item status could not be read', { error: describeError(err) });
      return { supported: false, reason: 'unsupported' };
    }
  }

  /** Reads the state after a successful change and broadcasts it. */
  private committed(): GeneralState {
    const state = this.getState();
    try {
      this.deps.broadcast(state);
    } catch (err) {
      // The change is applied: a failed notification must not report a failure.
      this.deps.logger.warn('general broadcast failed', { error: err instanceof Error ? err.name : typeof err });
    }
    return state;
  }

  private mergeOverDefaults(stored: unknown): GeneralPreferences {
    const result: GeneralPreferences = { ...DEFAULT_GENERAL_PREFERENCES };
    if (stored === undefined) return result;
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
      this.deps.logger.warn('stored preference is invalid; using defaults', { key: GENERAL_PREFERENCE_KEY });
      return result;
    }
    const shape = GeneralPreferencesSchema.shape;
    // Known field names only are logged (an unknown name is only counted); never values.
    const invalidFields: string[] = [];
    let unknownFields = 0;
    for (const [name, value] of Object.entries(stored)) {
      if (!isPreferenceName(name)) {
        unknownFields += 1;
        continue;
      }
      const parsed = shape[name].safeParse(value);
      if (parsed.success) result[name] = parsed.data;
      else invalidFields.push(name);
    }
    if (invalidFields.length > 0 || unknownFields > 0) {
      this.deps.logger.warn('stored preference has invalid fields; defaults used for them', {
        key: GENERAL_PREFERENCE_KEY,
        invalidFields,
        unknownFields,
      });
    }
    return result;
  }
}

function isPreferenceName(name: string): name is keyof GeneralPreferences {
  return Object.prototype.hasOwnProperty.call(DEFAULT_GENERAL_PREFERENCES, name);
}

/** Drops keys whose value is `undefined` (they must not erase a stored value). */
function definedOnly<T extends Record<string, unknown>>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}
