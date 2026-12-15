/** Errors raised by main-process services, mapped to IPC error codes. */
export class InvalidRequestError extends Error {
  override readonly name = 'InvalidRequestError';
}

export class ClientNotFoundError extends Error {
  override readonly name = 'ClientNotFoundError';
  constructor(clientId: string) {
    super(`Unknown terminal client: ${clientId}`);
  }
}

/** Phase 9 (L8): a renderer already holds the maximum number of terminal clients. */
export class TooManyClientsError extends Error {
  override readonly name = 'TooManyClientsError';
  constructor(max: number) {
    super(`Too many open terminals in this window (at most ${max}). Close some panes or tabs, then try again.`);
  }
}

// ---------------------------------------------------------------------------
// Phase 2 — projects & workspace. Messages are shown to the user as-is: they
// must stay user-safe (no SQL, no stack, no internal path other than the
// user's own project folder).
// ---------------------------------------------------------------------------

export const DATABASE_UNAVAILABLE_MESSAGE =
  'The TermHub database is unavailable: projects cannot be loaded or changed. Terminal features remain available.';

/** The metadata store is not open (open/migration failure, or app shutting down). */
export class DatabaseUnavailableError extends Error {
  override readonly name = 'DatabaseUnavailableError';
  constructor() {
    super(DATABASE_UNAVAILABLE_MESSAGE);
  }
}

export class ProjectNotFoundError extends Error {
  override readonly name = 'ProjectNotFoundError';
  constructor() {
    super('This project no longer exists.');
  }
}

export type ProjectPathInvalidReason = 'not-absolute' | 'not-found' | 'not-directory' | 'permission-denied' | 'root';

const PATH_INVALID_MESSAGES: Record<ProjectPathInvalidReason, string> = {
  'not-absolute': 'The folder path must be absolute.',
  'not-found': 'The folder does not exist.',
  'not-directory': 'The selected path is not a folder.',
  'permission-denied': 'TermHub does not have permission to read this folder.',
  root: 'The root folder (/) cannot be used as a project.',
};

export class ProjectPathInvalidError extends Error {
  override readonly name = 'ProjectPathInvalidError';
  constructor(readonly reason: ProjectPathInvalidReason) {
    super(PATH_INVALID_MESSAGES[reason]);
  }
}

export class ProjectPathExistsError extends Error {
  override readonly name = 'ProjectPathExistsError';
  constructor(existingProjectName?: string) {
    super(
      existingProjectName === undefined
        ? 'This folder is already registered as a project.'
        : `This folder is already registered as the project "${existingProjectName}".`,
    );
  }
}

export class ProjectHasLiveSessionsError extends Error {
  override readonly name = 'ProjectHasLiveSessionsError';
  constructor(readonly liveSessionCount: number) {
    super(
      `This project still has ${plural(liveSessionCount, 'active session')}. Stop ${
        liveSessionCount === 1 ? 'it' : 'them'
      } before removing the project.`,
    );
  }
}

export class ProjectHasSessionsError extends Error {
  override readonly name = 'ProjectHasSessionsError';
  constructor(readonly sessionCount: number) {
    super(
      `This project has ${plural(sessionCount, 'saved session')}. Confirm to remove the project and its session history from TermHub (the folder on disk is not deleted).`,
    );
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------------------
// Phase 4 — session manager. Same rule: user-safe messages only.
// ---------------------------------------------------------------------------

export class SessionRecordNotFoundError extends Error {
  override readonly name = 'SessionRecordNotFoundError';
  constructor() {
    super('This session no longer exists.');
  }
}

export class SessionIsLiveError extends Error {
  override readonly name = 'SessionIsLiveError';
  constructor(operation: 'delete' | 'restart') {
    super(
      operation === 'delete'
        ? 'This session is still running. Stop it first, then delete it.'
        : 'This session is still running: it cannot be restarted.',
    );
  }
}

export class SessionAlreadyLinkedError extends Error {
  override readonly name = 'SessionAlreadyLinkedError';
  constructor() {
    super('This tmux session already belongs to a TermHub session.');
  }
}

const WORKING_DIRECTORY_MESSAGES: Record<ProjectPathInvalidReason, string> = {
  'not-absolute': 'The working directory must be an absolute path.',
  'not-found': 'The working directory does not exist.',
  'not-directory': 'The working directory is not a folder.',
  'permission-denied': 'TermHub does not have permission to open the working directory.',
  root: 'The root folder (/) cannot be used as a working directory.',
};

export class WorkingDirectoryInvalidError extends Error {
  override readonly name = 'WorkingDirectoryInvalidError';
  constructor(readonly reason: ProjectPathInvalidReason) {
    super(WORKING_DIRECTORY_MESSAGES[reason]);
  }
}

// ---------------------------------------------------------------------------
// Phase 8 — restoration. Same rule: user-safe messages only.
// ---------------------------------------------------------------------------

export const DATABASE_NOT_RECOVERABLE_MESSAGE =
  'The database cannot be set aside: it is readable, or its problem would not be fixed by a new database.';

/** `system:recover-database` refused (status not `error` + `recoverable`, or the rename failed). */
export class DatabaseNotRecoverableError extends Error {
  override readonly name = 'DatabaseNotRecoverableError';
  constructor(message: string = DATABASE_NOT_RECOVERABLE_MESSAGE) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Phase 8 (review fix) — unreadable records. Same rule: user-safe messages
// only; the unreadable row itself is never echoed.
// ---------------------------------------------------------------------------

export type UnreadableConflictKey = 'tmux-session' | 'folder';

const UNREADABLE_CONFLICT_MESSAGES: Record<UnreadableConflictKey, string> = {
  'tmux-session': 'An unreadable record already uses this tmux session. Review unreadable records to remove it.',
  folder: 'An unreadable record already uses this folder. Review unreadable records to remove it.',
};

/** Adopt / create project / relocate: the unique key is held by an UNREADABLE row. */
export class RecordUnreadableConflictError extends Error {
  override readonly name = 'RecordUnreadableConflictError';
  constructor(readonly key: UnreadableConflictKey) {
    super(UNREADABLE_CONFLICT_MESSAGES[key]);
  }
}

/** records:delete-unreadable refused: the row is readable now, or gone. */
export class RecordNotUnreadableError extends Error {
  override readonly name = 'RecordNotUnreadableError';
  constructor() {
    super('This record is readable or no longer exists: it cannot be removed from the unreadable records.');
  }
}

/** records:delete-unreadable refused: session rows still reference the unreadable project. */
export class UnreadableProjectInUseError extends Error {
  override readonly name = 'UnreadableProjectInUseError';
  constructor(readonly sessionCount: number) {
    super(
      `This unreadable project is still used by ${plural(sessionCount, 'session record')}. Remove ${
        sessionCount === 1 ? 'it' : 'them'
      } first.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Phase 10 — import of the development build's data. User-safe messages only
// (no path: the source location is decided by Main and never shown).
// ---------------------------------------------------------------------------

export const IMPORT_NOT_AVAILABLE_MESSAGES = {
  noSource: 'No data from the development version of TermHub was found.',
  notEmpty: 'TermHub already has projects or sessions: the development data can only be imported into an empty TermHub.',
  databaseUnavailable: 'The TermHub database is unavailable: nothing can be imported.',
  empty: 'The development version of TermHub has no project or session to import.',
  busy: 'The development version of TermHub is writing to its data. Quit it, then try again.',
  unreadable: 'The data of the development version of TermHub could not be read. Nothing was changed.',
  newerSchema:
    'The data of the development version was created by a newer version of TermHub and cannot be imported by this one. Nothing was changed.',
  failed: 'The import failed. Your TermHub data was left unchanged.',
} as const;

/** `system:import-dev-data` refused or failed (nothing was changed). */
export class ImportNotAvailableError extends Error {
  override readonly name = 'ImportNotAvailableError';
  constructor(message: string = IMPORT_NOT_AVAILABLE_MESSAGES.noSource) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Phase 12 — Terminal Art (background ASCII art). Same rule: user-safe
// messages only.
// ---------------------------------------------------------------------------

export class TerminalArtImageNotFoundError extends Error {
  override readonly name = 'TerminalArtImageNotFoundError';
  constructor() {
    super('This image no longer exists.');
  }
}

export class TerminalArtImageLimitError extends Error {
  override readonly name = 'TerminalArtImageLimitError';
  constructor(readonly max: number) {
    super(`At most ${max} imported images are kept. Remove one before importing another.`);
  }
}

// ---------------------------------------------------------------------------
// Settings lot 2 — terminal appearance. Same rule: user-safe messages only.
// ---------------------------------------------------------------------------

export class ThemeNotFoundError extends Error {
  override readonly name = 'ThemeNotFoundError';
  constructor() {
    super('This terminal theme does not exist.');
  }
}

export class ThemeExistsError extends Error {
  override readonly name = 'ThemeExistsError';
  constructor() {
    super('A custom theme with this id already exists. Choose another id, or edit that theme.');
  }
}

export class ThemeBuiltinError extends Error {
  override readonly name = 'ThemeBuiltinError';
  constructor() {
    super('Built-in themes cannot be changed or deleted. Duplicate the theme to customize it.');
  }
}

export class ThemeLimitError extends Error {
  override readonly name = 'ThemeLimitError';
  constructor(readonly max: number) {
    super(`At most ${max} custom themes are kept. Delete one before adding another.`);
  }
}

// ---------------------------------------------------------------------------
// Settings lot 3 — General (launch at login).
// ---------------------------------------------------------------------------

export class LoginItemUnsupportedError extends Error {
  override readonly name = 'LoginItemUnsupportedError';
  constructor(reason: 'development' | 'unsupported') {
    super(
      reason === 'development'
        ? 'Launch at login is only available in the installed app.'
        : 'Launch at login is not supported on this system.',
    );
  }
}

/** macOS refused the change. The message is the system's (or a fixed one), never a path or a secret. */
export class LoginItemFailedError extends Error {
  override readonly name = 'LoginItemFailedError';
  constructor(systemMessage?: string) {
    super(
      systemMessage && systemMessage.trim() !== ''
        ? `macOS refused to change the login item: ${systemMessage.trim()}`
        : 'macOS did not apply the login item change.',
    );
  }
}

// ---------------------------------------------------------------------------
// Settings lot 5 — agents enabled for new sessions.
// ---------------------------------------------------------------------------

const DISABLED_AGENT_LABEL = { 'claude-code': 'Claude Code', codex: 'Codex' } as const;

/** sessions.create refused: the agent is disabled in Settings (new sessions only). */
export class AgentDisabledError extends Error {
  override readonly name = 'AgentDisabledError';
  constructor(agentType: keyof typeof DISABLED_AGENT_LABEL) {
    super(
      `${DISABLED_AGENT_LABEL[agentType]} is disabled for new sessions. Enable it in Settings > Agents & CLI.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Agent Intelligence phase 1 — File Changes Explorer (READ-ONLY). Fixed,
// user-safe messages: never a path, a file name or Git output.
// ---------------------------------------------------------------------------

/** The scan id / entry id is unknown or no longer kept by Main: list the changes again. */
export class StaleScanError extends Error {
  override readonly name = 'StaleScanError';
  constructor() {
    super('The list is out of date. Refresh it, then try again.');
  }
}

/** reveal refused: the file does not exist on disk (e.g. a deleted file). */
export class NotOnDiskError extends Error {
  override readonly name = 'NotOnDiskError';
  constructor() {
    super('This file does not exist on disk.');
  }
}

/** reveal refused: the resolved file is not inside the repository. */
export class OutsideRepositoryError extends Error {
  override readonly name = 'OutsideRepositoryError';
  constructor() {
    super('This file is not inside the repository.');
  }
}

/** Agent Intelligence phase 2: read / reveal refused, the resolved file left its skill location. */
export class OutsideSkillRootError extends Error {
  override readonly name = 'OutsideSkillRootError';
  constructor() {
    super('This file is not inside its skill location.');
  }
}

// ---------------------------------------------------------------------------
// Agent Intelligence phase 3 — Agent Command Center (READ-ONLY).
// ---------------------------------------------------------------------------

export const COMMANDS_LIST_FAILED_MESSAGE = "TermHub could not check this agent's commands. Try again.";

/** The agent detection failed unexpectedly (fixed message: never a path nor CLI output). */
export class CommandsListFailedError extends Error {
  override readonly name = 'CommandsListFailedError';
  constructor() {
    super(COMMANDS_LIST_FAILED_MESSAGE);
  }
}
