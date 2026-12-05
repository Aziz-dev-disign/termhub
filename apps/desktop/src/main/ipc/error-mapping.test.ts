import { describe, expect, it } from 'vitest';
import { SessionNotFoundError, SessionNotManagedError, TmuxNotFoundError } from '@termhub/terminal-engine';
import {
  ClientNotFoundError,
  DatabaseUnavailableError,
  InvalidRequestError,
  ProjectHasLiveSessionsError,
  ProjectHasSessionsError,
  ProjectNotFoundError,
  ProjectPathExistsError,
  ProjectPathInvalidError,
} from '../services/errors';
import { toIpcFailure, toUserMessage } from './error-mapping';

describe('toIpcFailure', () => {
  it.each([
    [new TmuxNotFoundError('tmux missing'), 'TMUX_NOT_FOUND'],
    [new SessionNotFoundError('termhub_a'), 'SESSION_NOT_FOUND'],
    [new SessionNotManagedError('work'), 'SESSION_NOT_MANAGED'],
    [new ClientNotFoundError('id'), 'CLIENT_NOT_FOUND'],
    [new InvalidRequestError('cwd must be an existing directory'), 'VALIDATION_ERROR'],
    [new DatabaseUnavailableError(), 'DATABASE_UNAVAILABLE'],
    [new ProjectNotFoundError(), 'PROJECT_NOT_FOUND'],
    [new ProjectPathInvalidError('root'), 'PROJECT_PATH_INVALID'],
    [new ProjectPathExistsError('Hoola'), 'PROJECT_PATH_EXISTS'],
    [new ProjectHasSessionsError(2), 'PROJECT_HAS_SESSIONS'],
    [new ProjectHasLiveSessionsError(1), 'PROJECT_HAS_LIVE_SESSIONS'],
  ])('maps %s to %s keeping its message', (err, code) => {
    expect(toIpcFailure(err)).toEqual({ ok: false, error: { code, message: err.message } });
  });

  it('maps by name when the class identity differs (duplicated module)', () => {
    const err = new Error('Unknown terminal client: x');
    err.name = 'ClientNotFoundError';
    expect(toIpcFailure(err)).toMatchObject({ error: { code: 'CLIENT_NOT_FOUND' } });
  });

  it.each([new Error('internal'), new TypeError('x is undefined'), 'a string', null, { code: 'EACCES' }])(
    'maps unknown value %j to a generic INTERNAL_ERROR',
    (value) => {
      expect(toIpcFailure(value)).toEqual({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Internal error' } });
    },
  );

  it('toUserMessage never exposes unknown error details', () => {
    expect(toUserMessage(new Error('/Users/me/secret'))).toBe('Internal error');
    expect(toUserMessage(new ClientNotFoundError('c1'))).toBe('Unknown terminal client: c1');
  });
});
