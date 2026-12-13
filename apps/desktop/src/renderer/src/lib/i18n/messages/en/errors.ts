/** English messages: errors (source catalog; fr/errors.ts must have the same shape). */

/**
 * Localized message per error code, used by `errorMessage()` (lib/app-error.ts)
 * for languages other than English (English shows Main's own message, which
 * is more precise). A function receives Main's raw message (English) when
 * that detail is worth keeping.
 */
export const errors = {
  codes: {
    VALIDATION_ERROR: 'The request was rejected because a value is invalid.',
    TMUX_NOT_FOUND: (detail: string) => `tmux is not available. ${detail}`,
    SESSION_NOT_FOUND: 'The tmux session no longer exists.',
    SESSION_NOT_MANAGED: 'This tmux session is not managed by TermHub.',
    CLIENT_NOT_FOUND: 'This terminal is no longer attached.',
    FORBIDDEN_SENDER: 'The request was refused: it did not come from a TermHub window.',
    DATABASE_UNAVAILABLE: 'The local database is unavailable.',
    PROJECT_NOT_FOUND: 'This project no longer exists.',
    PROJECT_PATH_INVALID: (detail: string) => `This folder cannot be used. ${detail}`,
    PROJECT_PATH_EXISTS: 'A project already uses this folder.',
    PROJECT_HAS_SESSIONS: 'This project still has sessions.',
    PROJECT_HAS_LIVE_SESSIONS: 'This project still has running sessions: stop them first.',
    SESSION_RECORD_NOT_FOUND: 'This session no longer exists.',
    SESSION_IS_LIVE: 'This session is still running: stop it first.',
    SESSION_ALREADY_LINKED: 'This tmux session already belongs to a TermHub session.',
    WORKING_DIRECTORY_INVALID: (detail: string) => `The working directory cannot be used. ${detail}`,
    AGENT_UNAVAILABLE: (detail: string) => `The agent is not available. ${detail}`,
    AGENT_RESUME_UNSUPPORTED: 'This agent cannot resume this conversation.',
    DATABASE_NOT_RECOVERABLE: 'The database cannot be recovered this way.',
    IMPORT_NOT_AVAILABLE: 'Import is not available.',
    RECORD_UNREADABLE_CONFLICT: 'An unreadable record already uses this name or folder. You can remove it from the unreadable records list.',
    RECORD_NOT_UNREADABLE: 'This record is readable, or no longer exists.',
    TOO_MANY_CLIENTS: 'Too many terminals are attached in this window. Close a pane or tab and try again.',
    TERMINAL_ART_IMAGE_NOT_FOUND: 'This image no longer exists.',
    TERMINAL_ART_IMAGE_LIMIT: 'The maximum number of imported images is reached. Delete one first.',
    THEME_NOT_FOUND: 'This theme no longer exists.',
    THEME_EXISTS: 'A custom theme with this id already exists.',
    THEME_BUILTIN: 'Built-in themes cannot be changed or deleted.',
    THEME_LIMIT: 'The maximum number of custom themes is reached. Delete one first.',
    LOGIN_ITEM_UNSUPPORTED: 'Launch at login is not available in this build or on this version of macOS.',
    LOGIN_ITEM_FAILED: (detail: string) => `macOS refused to change the login item. ${detail}`,
    AGENT_DISABLED: 'This agent is disabled for new sessions (Settings › Agents & CLI).',
    STALE_SCAN: 'The list was out of date: it was read again.',
    NOT_ON_DISK: 'The file does not exist on disk.',
    OUTSIDE_REPOSITORY: 'The file is outside the repository.',
    OUTSIDE_SKILL_ROOT: 'The file is outside its skill location.',
    GIT_ERROR: (detail: string) => `Git failed. ${detail}`,
    STALE_RETRY: 'The file kept changing while it was read. Refresh to try again.',
    INTERNAL_ERROR: (detail: string) => `An unexpected error occurred. ${detail}`,
    PRELOAD_MISSING: 'TermHub preload API is unavailable (window.termhub is missing). The app cannot reach the main process.',
    IPC_FAILURE: (detail: string) => `The window could not reach the main process. ${detail}`,
  },
};
