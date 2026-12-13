import { describe, expect, it } from 'vitest';
import { SessionNotFoundError, SessionNotManagedError, TmuxNotFoundError } from '@termhub/terminal-engine';
import {
  AgentDisabledError,
  ClientNotFoundError,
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
  ThemeBuiltinError,
  ThemeExistsError,
  ThemeLimitError,
  ThemeNotFoundError,
  UnreadableProjectInUseError,
  WorkingDirectoryInvalidError,
} from '../services/errors';
import { SessionProjectNotFoundError, SessionTmuxNameConflictError } from '@termhub/database';
import { AgentResumeUnsupportedError, AgentUnavailableError } from '@termhub/agents';
import { toIpcFailure, toUserMessage } from './error-mapping';

describe('toIpcFailure', () => {
  it.each([
    [new TmuxNotFoundError('tmux missing'), 'TMUX_NOT_FOUND'],
    [new SessionNotFoundError('termhub_a'), 'SESSION_NOT_FOUND'],
    [new SessionNotManagedError('work'), 'SESSION_NOT_MANAGED'],
    [new ClientNotFoundError('id'), 'CLIENT_NOT_FOUND'],
    [new InvalidRequestError('cwd must be an existing directory'), 'VALIDATION_ERROR'],
    [new DatabaseUnavailableError(), 'DATABASE_UNAVAILABLE'],
    [new ImportNotAvailableError(), 'IMPORT_NOT_AVAILABLE'],
    [new ProjectNotFoundError(), 'PROJECT_NOT_FOUND'],
    [new ProjectPathInvalidError('root'), 'PROJECT_PATH_INVALID'],
    [new ProjectPathExistsError('Hoola'), 'PROJECT_PATH_EXISTS'],
    [new ProjectHasSessionsError(2), 'PROJECT_HAS_SESSIONS'],
    [new ProjectHasLiveSessionsError(1), 'PROJECT_HAS_LIVE_SESSIONS'],
    [new SessionRecordNotFoundError(), 'SESSION_RECORD_NOT_FOUND'],
    [new SessionIsLiveError('delete'), 'SESSION_IS_LIVE'],
    [new SessionAlreadyLinkedError(), 'SESSION_ALREADY_LINKED'],
    [new WorkingDirectoryInvalidError('not-found'), 'WORKING_DIRECTORY_INVALID'],
    [new AgentUnavailableError('Codex is not available.'), 'AGENT_UNAVAILABLE'],
    [new AgentResumeUnsupportedError('No conversation id is recorded.'), 'AGENT_RESUME_UNSUPPORTED'],
    [new RecordUnreadableConflictError('tmux-session'), 'RECORD_UNREADABLE_CONFLICT'],
    [new RecordUnreadableConflictError('folder'), 'RECORD_UNREADABLE_CONFLICT'],
    [new RecordNotUnreadableError(), 'RECORD_NOT_UNREADABLE'],
    [new UnreadableProjectInUseError(2), 'PROJECT_HAS_SESSIONS'],
    [new ThemeNotFoundError(), 'THEME_NOT_FOUND'],
    [new ThemeExistsError(), 'THEME_EXISTS'],
    [new ThemeBuiltinError(), 'THEME_BUILTIN'],
    [new ThemeLimitError(100), 'THEME_LIMIT'],
    [new LoginItemUnsupportedError('development'), 'LOGIN_ITEM_UNSUPPORTED'],
    [new LoginItemFailedError('Operation not permitted'), 'LOGIN_ITEM_FAILED'],
    [new AgentDisabledError('claude-code'), 'AGENT_DISABLED'],
    [new AgentDisabledError('codex'), 'AGENT_DISABLED'],
    [new StaleScanError(), 'STALE_SCAN'],
    [new NotOnDiskError(), 'NOT_ON_DISK'],
    [new OutsideRepositoryError(), 'OUTSIDE_REPOSITORY'],
    [new OutsideSkillRootError(), 'OUTSIDE_SKILL_ROOT'],
  ])('maps %s to %s keeping its message', (err, code) => {
    expect(toIpcFailure(err)).toEqual({ ok: false, error: { code, message: err.message } });
  });

  it.each([
    [new SessionTmuxNameConflictError('UNIQUE constraint failed: sessions.tmux_session_name'), 'SESSION_ALREADY_LINKED'],
    [new SessionProjectNotFoundError('FOREIGN KEY constraint failed'), 'PROJECT_NOT_FOUND'],
  ])('maps raw repository error %s to %s with a fixed, SQL-free message', (err, code) => {
    const result = toIpcFailure(err);
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(JSON.stringify(result)).not.toMatch(/constraint|sessions\./i);
  });

  it.each([
    ['StaleScanError', 'STALE_SCAN'],
    ['NotOnDiskError', 'NOT_ON_DISK'],
    ['OutsideRepositoryError', 'OUTSIDE_REPOSITORY'],
    ['OutsideSkillRootError', 'OUTSIDE_SKILL_ROOT'],
  ])('changes errors (%s) map to %s with a fixed, path-free message even by name', (name, code) => {
    const err = new Error('/Users/me/secret/repo/file.ts');
    err.name = name;
    const result = toIpcFailure(err);
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(JSON.stringify(result)).not.toContain('/Users');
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
