import type { IpcResult } from '@termhub/shared';

import { PRELOAD_MISSING_MESSAGE } from '@renderer/lib/termhub-api';

/** Which user action (or background load) produced an error. */
export type ErrorContext =
  | 'system'
  | 'sessions'
  | 'create'
  | 'attach'
  | 'detach'
  | 'terminal'
  | 'stop'
  | 'session-info'
  | 'session'
  | 'projects'
  | 'agents'
  | 'updates'
  | 'terminal-art'
  | 'appearance'
  | 'general'
  | 'ui-appearance'
  | 'workspace-preferences';

/** An error surfaced to the user. */
export interface AppError {
  context: ErrorContext;
  code: string;
  message: string;
}

export function preloadMissing(context: ErrorContext): AppError {
  return { context, code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE };
}

export function toAppError<T>(
  context: ErrorContext,
  result: Extract<IpcResult<T>, { ok: false }>,
): AppError {
  return { context, code: result.error.code, message: result.error.message };
}

/** Normalizes a rejected promise (IPC transport failure) into an AppError. */
export function fromThrown(context: ErrorContext, cause: unknown): AppError {
  const message = cause instanceof Error ? cause.message : String(cause);
  return { context, code: 'IPC_FAILURE', message };
}
