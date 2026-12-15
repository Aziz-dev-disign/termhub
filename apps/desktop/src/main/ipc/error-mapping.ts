import { fail, type IpcErrorCode, type IpcResult } from '@termhub/shared';
import {
  SessionNotFoundError,
  SessionNotManagedError,
  TmuxNotFoundError,
} from '@termhub/terminal-engine';
import { AgentResumeUnsupportedError, AgentUnavailableError } from '@termhub/agents';
import { ProjectPathConflictError, SessionProjectNotFoundError, SessionTmuxNameConflictError } from '@termhub/database';
import {
  AgentDisabledError,
  ClientNotFoundError,
  CommandsListFailedError,
  COMMANDS_LIST_FAILED_MESSAGE,
  DatabaseNotRecoverableError,
  DatabaseUnavailableError,
  ImportNotAvailableError,
  InvalidRequestError,
  LoginItemFailedError,
  LoginItemUnsupportedError,
  NotOnDiskError,
  OutsideRepositoryError,
  OutsideSkillRootError,
  ProjectHasLiveSessionsError,
  ProjectHasSessionsError,
  ProjectNotFoundError,
  ProjectPathExistsError,
  ProjectPathInvalidError,
  RecordNotUnreadableError,
  RecordUnreadableConflictError,
  SessionAlreadyLinkedError,
  SessionIsLiveError,
  SessionRecordNotFoundError,
  StaleScanError,
  TerminalArtImageLimitError,
  TerminalArtImageNotFoundError,
  ThemeBuiltinError,
  ThemeExistsError,
  ThemeLimitError,
  ThemeNotFoundError,
  TooManyClientsError,
  UnreadableProjectInUseError,
  WorkingDirectoryInvalidError,
} from '../services/errors';

/**
 * Single source of truth for domain error -> IpcErrorCode mapping. Add new
 * domain errors here (never map them ad hoc in handlers).
 */
type ErrorClass = abstract new (...args: never[]) => Error;

/** [class, name fallback, code, fixed message (when the error's own message is not user-safe)] */
const MAPPINGS: ReadonlyArray<readonly [ErrorClass, string, IpcErrorCode, string?]> = [
  [TmuxNotFoundError, 'TmuxNotFoundError', 'TMUX_NOT_FOUND'],
  [SessionNotFoundError, 'SessionNotFoundError', 'SESSION_NOT_FOUND'],
  [SessionNotManagedError, 'SessionNotManagedError', 'SESSION_NOT_MANAGED'],
  [ClientNotFoundError, 'ClientNotFoundError', 'CLIENT_NOT_FOUND'],
  [InvalidRequestError, 'InvalidRequestError', 'VALIDATION_ERROR'],
  [DatabaseUnavailableError, 'DatabaseUnavailableError', 'DATABASE_UNAVAILABLE'],
  [ProjectNotFoundError, 'ProjectNotFoundError', 'PROJECT_NOT_FOUND'],
  [ProjectPathInvalidError, 'ProjectPathInvalidError', 'PROJECT_PATH_INVALID'],
  [ProjectPathExistsError, 'ProjectPathExistsError', 'PROJECT_PATH_EXISTS'],
  [ProjectHasSessionsError, 'ProjectHasSessionsError', 'PROJECT_HAS_SESSIONS'],
  [ProjectHasLiveSessionsError, 'ProjectHasLiveSessionsError', 'PROJECT_HAS_LIVE_SESSIONS'],
  // Safety net: the ProjectService converts it, but a raw repository error
  // must still map to the right code (its message may carry SQL details).
  [
    ProjectPathConflictError,
    'ProjectPathConflictError',
    'PROJECT_PATH_EXISTS',
    'This folder is already registered as a project.',
  ],
  // Phase 4 — session manager.
  [SessionRecordNotFoundError, 'SessionRecordNotFoundError', 'SESSION_RECORD_NOT_FOUND'],
  [SessionIsLiveError, 'SessionIsLiveError', 'SESSION_IS_LIVE'],
  [SessionAlreadyLinkedError, 'SessionAlreadyLinkedError', 'SESSION_ALREADY_LINKED'],
  [WorkingDirectoryInvalidError, 'WorkingDirectoryInvalidError', 'WORKING_DIRECTORY_INVALID'],
  // Raw repository errors (safety net; messages replaced by fixed user-safe ones).
  [
    SessionTmuxNameConflictError,
    'SessionTmuxNameConflictError',
    'SESSION_ALREADY_LINKED',
    'This tmux session already belongs to a TermHub session.',
  ],
  [SessionProjectNotFoundError, 'SessionProjectNotFoundError', 'PROJECT_NOT_FOUND', 'This project no longer exists.'],
  // Phase 5 — agents. AgentService re-throws adapter errors with fixed,
  // user-safe messages (agent name + status; no path, no CLI output, no id).
  [AgentUnavailableError, 'AgentUnavailableError', 'AGENT_UNAVAILABLE'],
  [AgentResumeUnsupportedError, 'AgentResumeUnsupportedError', 'AGENT_RESUME_UNSUPPORTED'],
  // Phase 8 — restoration.
  [DatabaseNotRecoverableError, 'DatabaseNotRecoverableError', 'DATABASE_NOT_RECOVERABLE'],
  // Phase 8 (review fix) — unreadable records.
  [RecordUnreadableConflictError, 'RecordUnreadableConflictError', 'RECORD_UNREADABLE_CONFLICT'],
  [RecordNotUnreadableError, 'RecordNotUnreadableError', 'RECORD_NOT_UNREADABLE'],
  [UnreadableProjectInUseError, 'UnreadableProjectInUseError', 'PROJECT_HAS_SESSIONS'],
  // Phase 9 — per-renderer terminal client cap.
  [TooManyClientsError, 'TooManyClientsError', 'TOO_MANY_CLIENTS'],
  // Phase 10 — import of the development build's data.
  [ImportNotAvailableError, 'ImportNotAvailableError', 'IMPORT_NOT_AVAILABLE'],
  // Phase 12 — Terminal Art.
  [TerminalArtImageNotFoundError, 'TerminalArtImageNotFoundError', 'TERMINAL_ART_IMAGE_NOT_FOUND'],
  [TerminalArtImageLimitError, 'TerminalArtImageLimitError', 'TERMINAL_ART_IMAGE_LIMIT'],
  // Settings lot 2 — terminal appearance.
  [ThemeNotFoundError, 'ThemeNotFoundError', 'THEME_NOT_FOUND'],
  [ThemeExistsError, 'ThemeExistsError', 'THEME_EXISTS'],
  [ThemeBuiltinError, 'ThemeBuiltinError', 'THEME_BUILTIN'],
  [ThemeLimitError, 'ThemeLimitError', 'THEME_LIMIT'],
  // Settings lot 3 — General.
  [LoginItemUnsupportedError, 'LoginItemUnsupportedError', 'LOGIN_ITEM_UNSUPPORTED'],
  [LoginItemFailedError, 'LoginItemFailedError', 'LOGIN_ITEM_FAILED'],
  // Settings lot 5 — agents enabled for new sessions.
  [AgentDisabledError, 'AgentDisabledError', 'AGENT_DISABLED'],
  // Agent Intelligence phase 1 — File Changes Explorer (fixed messages: never a path).
  [StaleScanError, 'StaleScanError', 'STALE_SCAN', 'The list is out of date. Refresh it, then try again.'],
  [NotOnDiskError, 'NotOnDiskError', 'NOT_ON_DISK', 'This file does not exist on disk.'],
  [OutsideRepositoryError, 'OutsideRepositoryError', 'OUTSIDE_REPOSITORY', 'This file is not inside the repository.'],
  // Agent Intelligence phase 2 — Skills Explorer (fixed message: never a path).
  [OutsideSkillRootError, 'OutsideSkillRootError', 'OUTSIDE_SKILL_ROOT', 'This file is not inside its skill location.'],
  // Agent Intelligence phase 3 — Agent Command Center (no dedicated code: fixed, user-safe message).
  [CommandsListFailedError, 'CommandsListFailedError', 'INTERNAL_ERROR', COMMANDS_LIST_FAILED_MESSAGE],
];

/**
 * Converts a thrown value into an IpcResult failure. Known domain errors keep
 * their message; anything else becomes a generic INTERNAL_ERROR so that no
 * stack trace or internal detail reaches the renderer.
 */
export function toIpcFailure(err: unknown): IpcResult<never> {
  if (err instanceof Error) {
    for (const [cls, name, code, fixedMessage] of MAPPINGS) {
      // Name fallback guards against duplicated class identities.
      if (err.name === name || err instanceof cls) return fail(code, fixedMessage ?? err.message);
    }
  }
  return fail('INTERNAL_ERROR', 'Internal error');
}

/** User-safe message for an error reported asynchronously (no stack). */
export function toUserMessage(err: unknown): string {
  const result = toIpcFailure(err);
  return result.ok ? 'Unknown error' : result.error.message;
}
