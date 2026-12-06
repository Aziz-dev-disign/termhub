import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel, SendChannel } from '@termhub/shared';
import { SessionNotFoundError, SessionNotManagedError, TmuxNotFoundError } from '@termhub/terminal-engine';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import type { SessionService } from '../services/session-service';
import type { TerminalService } from '../services/terminal-service';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerTerminalHandlers } from './terminal';

const CLIENT_ID = '3b241101-e2bb-4255-8caf-4136c566a962';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup() {
  const invokeHandlers = new Map<string, Listener>();
  const sendHandlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void invokeHandlers.set(channel, listener),
    on: (channel, listener) => void sendHandlers.set(channel, listener),
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => true, logger });
  const terminal = {
    getSessionInfo: vi.fn(),
    killSession: vi.fn(async () => undefined),
    ack: vi.fn(),
  };
  // Phase 4: kill-session goes through SessionService (marks linked records).
  const sessions = { killTmuxSession: vi.fn(async () => undefined) };
  const ctx = {
    terminal: terminal as unknown as TerminalService,
    sessions: sessions as unknown as SessionService,
  } as AppContext;
  registerTerminalHandlers(ipc as unknown as MainIpcRegistrar, ctx);
  const sender = { id: 1 };
  const invoke = (channel: string, payload: unknown) => invokeHandlers.get(channel)!({ sender }, payload);
  const send = (channel: string, payload: unknown) => sendHandlers.get(channel)!({ sender }, payload);
  return { terminal, sessions, invoke, send, sender, invokeHandlers };
}

describe('terminal:kill-session', () => {
  it.each([
    ['missing confirm', { sessionName: 'termhub_a' }],
    ['confirm false', { sessionName: 'termhub_a', confirm: false }],
    ['confirm truthy string', { sessionName: 'termhub_a', confirm: 'true' }],
    ['non-managed name', { sessionName: 'work', confirm: true }],
    ['no payload', undefined],
  ])('rejects %s with VALIDATION_ERROR and never kills', async (_label, payload) => {
    const { terminal, sessions, invoke } = setup();
    await expect(invoke(InvokeChannel.TerminalKillSession, payload)).resolves.toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(terminal.killSession).not.toHaveBeenCalled();
    expect(sessions.killTmuxSession).not.toHaveBeenCalled();
  });

  it('kills a managed session (through SessionService) when confirm is true', async () => {
    const { sessions, invoke } = setup();
    await expect(
      invoke(InvokeChannel.TerminalKillSession, { sessionName: 'termhub_a', confirm: true }),
    ).resolves.toEqual({ ok: true, data: undefined });
    expect(sessions.killTmuxSession).toHaveBeenCalledWith('termhub_a');
  });

  it.each([
    [new SessionNotFoundError('gone'), 'SESSION_NOT_FOUND'],
    [new SessionNotManagedError('nope'), 'SESSION_NOT_MANAGED'],
    [new TmuxNotFoundError('tmux missing'), 'TMUX_NOT_FOUND'],
  ])('maps %s to %s', async (err, code) => {
    const { sessions, invoke } = setup();
    sessions.killTmuxSession.mockRejectedValueOnce(err);
    await expect(
      invoke(InvokeChannel.TerminalKillSession, { sessionName: 'termhub_a', confirm: true }),
    ).resolves.toMatchObject({ ok: false, error: { code } });
  });
});

describe('removed Phase 0 channels', () => {
  it('terminal:create-session and terminal:list-sessions are not registered', () => {
    const { invokeHandlers } = setup();
    expect(invokeHandlers.has('terminal:create-session')).toBe(false);
    expect(invokeHandlers.has('terminal:list-sessions')).toBe(false);
  });
});

describe('terminal:get-session-info', () => {
  it('validates the session name', async () => {
    const { terminal, invoke } = setup();
    await expect(invoke(InvokeChannel.TerminalGetSessionInfo, { sessionName: 'main' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(terminal.getSessionInfo).not.toHaveBeenCalled();
  });

  it('returns the details', async () => {
    const { terminal, invoke } = setup();
    terminal.getSessionInfo.mockResolvedValueOnce({ name: 'termhub_a' });
    await expect(invoke(InvokeChannel.TerminalGetSessionInfo, { sessionName: 'termhub_a' })).resolves.toEqual({
      ok: true,
      data: { name: 'termhub_a' },
    });
  });

  it.each([
    [new SessionNotFoundError('gone'), 'SESSION_NOT_FOUND'],
    [new SessionNotManagedError('nope'), 'SESSION_NOT_MANAGED'],
    [new TmuxNotFoundError('tmux missing'), 'TMUX_NOT_FOUND'],
    [new Error('tmux: /private/path exploded'), 'INTERNAL_ERROR'],
  ])('maps %s to %s', async (err, code) => {
    const { terminal, invoke } = setup();
    terminal.getSessionInfo.mockRejectedValueOnce(err);
    await expect(invoke(InvokeChannel.TerminalGetSessionInfo, { sessionName: 'termhub_a' })).resolves.toMatchObject({
      ok: false,
      error: { code },
    });
  });
});

describe('terminal:ack', () => {
  it('forwards a valid ack with the sender', () => {
    const { terminal, send, sender } = setup();
    send(SendChannel.TerminalAck, { clientId: CLIENT_ID, bytes: 1024 });
    expect(terminal.ack).toHaveBeenCalledWith(sender, { clientId: CLIENT_ID, bytes: 1024 });
  });

  it.each([
    { clientId: CLIENT_ID, bytes: 0 },
    { clientId: CLIENT_ID, bytes: -10 },
    { clientId: CLIENT_ID, bytes: 1.5 },
    { clientId: CLIENT_ID, bytes: 128 * 1024 * 1024 },
    { clientId: CLIENT_ID },
    { bytes: 10 },
  ])('drops invalid ack %j', (payload) => {
    const { terminal, send } = setup();
    send(SendChannel.TerminalAck, payload);
    expect(terminal.ack).not.toHaveBeenCalled();
  });
});
