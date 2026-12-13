/**
 * Every `invoke` IPC call resolves to an IpcResult instead of throwing, so
 * that errors cross the process boundary with a stable, typed shape.
 */
export type IpcErrorCode =
  | 'VALIDATION_ERROR'
  | 'TMUX_NOT_FOUND'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_NOT_MANAGED'
  | 'CLIENT_NOT_FOUND'
  | 'FORBIDDEN_SENDER'
  | 'DATABASE_UNAVAILABLE'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_PATH_INVALID'
  | 'PROJECT_PATH_EXISTS'
  | 'PROJECT_HAS_SESSIONS'
  | 'PROJECT_HAS_LIVE_SESSIONS'
  // Phase 4 — session manager
  /** No TermHub session record with this id. */
  | 'SESSION_RECORD_NOT_FOUND'
  /** Operation refused because the session's tmux session is alive (delete, restart). */
  | 'SESSION_IS_LIVE'
  /** Adopt refused: the tmux session already belongs to a TermHub session record. */
  | 'SESSION_ALREADY_LINKED'
  /** Working directory missing / not a directory / not accessible. */
  | 'WORKING_DIRECTORY_INVALID'
  // Phase 5 — agents
  /** The requested agent CLI is missing, unsupported (version lacks a required option) or failed detection. */
  | 'AGENT_UNAVAILABLE'
  /** The requested resume mode is not supported by this agent, or no conversation id is recorded. */
  | 'AGENT_RESUME_UNSUPPORTED'
  // Phase 8 — restoration
  /** recoverDatabase refused: the database is readable, or its failure is not fixed by a new file. */
  | 'DATABASE_NOT_RECOVERABLE'
  /** Phase 10: importDevData refused (no source, own database not empty, or database unavailable). */
  | 'IMPORT_NOT_AVAILABLE'
  /**
   * Adopt / create project / relocate refused: an UNREADABLE row already holds
   * this tmux session name or folder path. It can be removed explicitly via
   * records.deleteUnreadable (the message says so).
   */
  | 'RECORD_UNREADABLE_CONFLICT'
  /** records.deleteUnreadable refused: the row is readable (or gone). */
  | 'RECORD_NOT_UNREADABLE'
  // Phase 9 — hardening
  /** terminal.attach refused: this window already holds MAX_TERMINAL_CLIENTS_PER_RENDERER clients. */
  | 'TOO_MANY_CLIENTS'
  // Phase 12 — Terminal Art
  /** deleteImage / setPreferences refused: no imported image with this id. */
  | 'TERMINAL_ART_IMAGE_NOT_FOUND'
  /** importImage refused: the maximum number of imported images is already reached. */
  | 'TERMINAL_ART_IMAGE_LIMIT'
  // Settings lot 2 — terminal appearance
  /** The referenced terminal theme exists neither as a built-in nor as a custom theme. */
  | 'THEME_NOT_FOUND'
  /** saveTheme refused: a custom theme with this id exists and `replace` was false. */
  | 'THEME_EXISTS'
  /** saveTheme / deleteTheme refused: built-in themes are immutable. */
  | 'THEME_BUILTIN'
  /** saveTheme refused: MAX_CUSTOM_THEMES custom themes already exist. */
  | 'THEME_LIMIT'
  // Settings lot 3 — General
  /** setLaunchAtLogin refused: development build or unsupported system (see LoginItemStatus). */
  | 'LOGIN_ITEM_UNSUPPORTED'
  /** macOS refused to register / unregister the login item (message from the system, no secrets). */
  | 'LOGIN_ITEM_FAILED'
  // Settings lot 5 — agents
  /** sessions.create refused: this agent is disabled in Settings > Agents & CLI (new sessions only). */
  | 'AGENT_DISABLED'
  // Agent Intelligence phase 1 — File Changes Explorer
  /** The scan id / entry id is unknown or no longer kept: list the changes again. */
  | 'STALE_SCAN'
  /** reveal refused: the file does not exist on disk (e.g. a deleted file). */
  | 'NOT_ON_DISK'
  /** reveal / read refused: the resolved file is not inside the repository. */
  | 'OUTSIDE_REPOSITORY'
  /** read / reveal refused: the resolved file is not inside its skill location. */
  | 'OUTSIDE_SKILL_ROOT'
  | 'INTERNAL_ERROR';

export interface IpcError {
  code: IpcErrorCode;
  message: string;
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError };

export const ok = <T>(data: T): IpcResult<T> => ({ ok: true, data });
export const fail = (code: IpcErrorCode, message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message },
});
