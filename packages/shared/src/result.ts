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
