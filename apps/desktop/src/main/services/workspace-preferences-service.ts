import type { JsonValue } from '@termhub/database';
import {
  DEFAULT_WORKSPACE_PREFERENCES,
  WorkspacePreferencesSchema,
  isAgentEnabled,
  type AgentType,
  type SetWorkspacePreferencesRequest,
  type WorkspacePreferences,
} from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import { requireDatabase, type DatabaseProvider } from './project-service';

/** `preferences` key of the workspace & agent preferences (global scope). */
export const WORKSPACE_PREFERENCE_KEY = 'workspace.preferences';

export interface WorkspacePreferencesServiceDeps {
  database: DatabaseProvider;
  logger: Logger;
  /** Sends the full new preferences to every window, after each successful set. */
  broadcast: (prefs: WorkspacePreferences) => void;
}

type AgentName = keyof WorkspacePreferences['enabledAgents'];

/**
 * Settings lot 5 — Workspace & Sessions and Agents & CLI preferences.
 *
 * - Stored in `preferences` under `workspace.preferences`. Reading is lenient:
 *   each valid stored field is merged over the defaults (`enabledAgents` per
 *   agent); an invalid value falls back to its default and is logged WITHOUT
 *   its content. Without a database, reads return the defaults (today's
 *   behavior); `set` fails with DATABASE_UNAVAILABLE.
 * - Nothing here touches tmux, a process, a terminal client or an agent's
 *   installation / authentication. `sessions.create` asks `isAgentEnabled`
 *   (new sessions only).
 */
export class WorkspacePreferencesService {
  constructor(private readonly deps: WorkspacePreferencesServiceDeps) {}

  /** Current preferences; the defaults when the database is unavailable or unreadable. */
  get(): WorkspacePreferences {
    const db = this.deps.database.database;
    if (!db) return defaults();
    let stored: unknown;
    try {
      stored = db.preferences.get(WORKSPACE_PREFERENCE_KEY)?.value;
    } catch (err) {
      this.deps.logger.warn('workspace preferences could not be read; using defaults', { error: describeError(err) });
      return defaults();
    }
    return this.mergeOverDefaults(stored);
  }

  set(req: SetWorkspacePreferencesRequest): WorkspacePreferences {
    const db = requireDatabase(this.deps.database);
    const current = this.get();
    const { enabledAgents, ...rest } = req.patch;
    const next: WorkspacePreferences = {
      ...current,
      ...definedOnly(rest),
      enabledAgents: { ...current.enabledAgents, ...definedOnly(enabledAgents ?? {}) },
    };
    db.preferences.set(WORKSPACE_PREFERENCE_KEY, next as unknown as JsonValue);
    const committed = this.get();
    try {
      this.deps.broadcast(committed);
    } catch (err) {
      // The change is applied: a failed notification must not report a failure.
      this.deps.logger.warn('workspace preferences broadcast failed', {
        error: err instanceof Error ? err.name : typeof err,
      });
    }
    return committed;
  }

  /** Whether NEW sessions of this agent may be created. The shell is always enabled. */
  isAgentEnabled(agentType: AgentType): boolean {
    return isAgentEnabled(this.get(), agentType);
  }

  // -------------------------------------------------------------------------

  private mergeOverDefaults(stored: unknown): WorkspacePreferences {
    const result = defaults();
    if (stored === undefined) return result;
    if (!isPlainObject(stored)) {
      this.deps.logger.warn('stored preference is invalid; using defaults', { key: WORKSPACE_PREFERENCE_KEY });
      return result;
    }
    const shape = WorkspacePreferencesSchema.shape;
    // Known field names only are logged (an unknown name is only counted); never values.
    const invalidFields: string[] = [];
    let unknownFields = 0;
    for (const [name, value] of Object.entries(stored)) {
      switch (name) {
        case 'openSessionIn': {
          const parsed = shape.openSessionIn.safeParse(value);
          if (parsed.success) result.openSessionIn = parsed.data;
          else invalidFields.push(name);
          break;
        }
        case 'liveTabs': {
          const parsed = shape.liveTabs.safeParse(value);
          if (parsed.success) result.liveTabs = parsed.data;
          else invalidFields.push(name);
          break;
        }
        case 'defaultAgent': {
          const parsed = shape.defaultAgent.safeParse(value);
          if (parsed.success) result.defaultAgent = parsed.data;
          else invalidFields.push(name);
          break;
        }
        case 'enabledAgents': {
          if (!isPlainObject(value)) {
            invalidFields.push(name);
            break;
          }
          for (const [agent, enabled] of Object.entries(value)) {
            if (!isAgentName(agent)) {
              unknownFields += 1;
            } else if (typeof enabled === 'boolean') {
              result.enabledAgents[agent] = enabled;
            } else {
              invalidFields.push(`enabledAgents.${agent}`);
            }
          }
          break;
        }
        default:
          unknownFields += 1;
      }
    }
    if (invalidFields.length > 0 || unknownFields > 0) {
      this.deps.logger.warn('stored preference has invalid fields; defaults used for them', {
        key: WORKSPACE_PREFERENCE_KEY,
        invalidFields,
        unknownFields,
      });
    }
    return result;
  }
}

/** A fresh, mutable copy of the defaults (the shared constant is frozen). */
function defaults(): WorkspacePreferences {
  return { ...DEFAULT_WORKSPACE_PREFERENCES, enabledAgents: { ...DEFAULT_WORKSPACE_PREFERENCES.enabledAgents } };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAgentName(name: string): name is AgentName {
  return Object.prototype.hasOwnProperty.call(DEFAULT_WORKSPACE_PREFERENCES.enabledAgents, name);
}

/** Drops keys whose value is `undefined` (they must not erase a stored value). */
function definedOnly<T extends object>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}
