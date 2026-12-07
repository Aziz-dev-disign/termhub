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
