import { fail, type IpcErrorCode, type IpcResult } from '@termhub/shared';
import {
  SessionNotFoundError,
  SessionNotManagedError,
  TmuxNotFoundError,
} from '@termhub/terminal-engine';
import { ClientNotFoundError, InvalidRequestError } from '../services/errors';

type ErrorClass = abstract new (...args: never[]) => Error;

const MAPPINGS: ReadonlyArray<readonly [ErrorClass, string, IpcErrorCode]> = [
  [TmuxNotFoundError, 'TmuxNotFoundError', 'TMUX_NOT_FOUND'],
  [SessionNotFoundError, 'SessionNotFoundError', 'SESSION_NOT_FOUND'],
  [SessionNotManagedError, 'SessionNotManagedError', 'SESSION_NOT_MANAGED'],
  [ClientNotFoundError, 'ClientNotFoundError', 'CLIENT_NOT_FOUND'],
  [InvalidRequestError, 'InvalidRequestError', 'VALIDATION_ERROR'],
];

/**
 * Converts a thrown value into an IpcResult failure. Known domain errors keep
 * their message; anything else becomes a generic INTERNAL_ERROR so that no
 * stack trace or internal detail reaches the renderer.
 */
export function toIpcFailure(err: unknown): IpcResult<never> {
  if (err instanceof Error) {
    for (const [cls, name, code] of MAPPINGS) {
      // Name fallback guards against duplicated class identities.
      if (err.name === name || err instanceof cls) return fail(code, err.message);
    }
  }
  return fail('INTERNAL_ERROR', 'Internal error');
}
