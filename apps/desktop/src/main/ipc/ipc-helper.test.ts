import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { InvokeChannel, SendChannel } from '@termhub/shared';
import { SessionNotFoundError } from '@termhub/terminal-engine';
import type { Logger } from '../logger';
import { ClientNotFoundError } from '../services/errors';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';

interface FakeEvent {
  trusted: boolean;
}

type Listener = (event: FakeEvent, ...args: unknown[]) => unknown;

function setup() {
  const invokeHandlers = new Map<string, Listener>();
  const sendHandlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<FakeEvent, FakeEvent> = {
    handle: (channel, listener) => void invokeHandlers.set(channel, listener),
    on: (channel, listener) => void sendHandlers.set(channel, listener),
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar<FakeEvent, FakeEvent>({
    ipcMain,
    isTrustedSender: (event) => event.trusted,
    logger,
  });
  const invoke = (channel: string, event: FakeEvent, ...args: unknown[]) => {
    const listener = invokeHandlers.get(channel);
    if (!listener) throw new Error(`no handler for ${channel}`);
    return listener(event, ...args);
  };
  const send = (channel: string, event: FakeEvent, ...args: unknown[]) => {
    const listener = sendHandlers.get(channel);
    if (!listener) throw new Error(`no listener for ${channel}`);
    listener(event, ...args);
  };
  return { ipc, invoke, send, logger };
}

const trusted: FakeEvent = { trusted: true };
const untrusted: FakeEvent = { trusted: false };
const schema = z.object({ n: z.number().int() });

describe('handleInvoke', () => {
  it('wraps handler data in ok() and passes parsed input and event', async () => {
    const { ipc, invoke } = setup();
    const handler = vi.fn((input: { n: number }) => input.n * 2);
    ipc.handleInvoke(InvokeChannel.TerminalAttach, schema, handler);
    await expect(invoke(InvokeChannel.TerminalAttach, trusted, { n: 21 })).resolves.toEqual({ ok: true, data: 42 });
    expect(handler).toHaveBeenCalledWith({ n: 21 }, trusted);
  });

  it('passes undefined input for channels without schema', async () => {
    const { ipc, invoke } = setup();
    const handler = vi.fn(async () => 'info');
    ipc.handleInvoke(InvokeChannel.SystemGetInfo, null, handler);
    await expect(invoke(InvokeChannel.SystemGetInfo, trusted, { ignored: true })).resolves.toEqual({
      ok: true,
      data: 'info',
    });
    expect(handler).toHaveBeenCalledWith(undefined, trusted);
  });

  it('rejects untrusted senders with FORBIDDEN_SENDER before validation or handler', async () => {
    const { ipc, invoke } = setup();
    const handler = vi.fn();
    ipc.handleInvoke(InvokeChannel.TerminalAttach, schema, handler);
    await expect(invoke(InvokeChannel.TerminalAttach, untrusted, { n: 'bad' })).resolves.toEqual({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER', message: 'Sender is not allowed' },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('treats a throwing sender check as untrusted', async () => {
    const { ipc, invoke } = setup();
    ipc.handleInvoke(InvokeChannel.SystemGetInfo, null, () => 'x');
    const exploding = {
      get trusted(): boolean {
        throw new Error('destroyed');
      },
    };
    await expect(invoke(InvokeChannel.SystemGetInfo, exploding)).resolves.toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    });
  });

  it('returns VALIDATION_ERROR without echoing the input', async () => {
    const { ipc, invoke } = setup();
    const handler = vi.fn();
    ipc.handleInvoke(InvokeChannel.TerminalAttach, schema, handler);
    const result = (await invoke(InvokeChannel.TerminalAttach, trusted, { n: 'rm -rf /' })) as {
      ok: false;
      error: { code: string; message: string };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('VALIDATION_ERROR');
    expect(result.error.message).toContain('n:');
    expect(result.error.message).not.toContain('rm -rf');
    expect(handler).not.toHaveBeenCalled();
  });

  it('maps thrown domain errors to their code and message', async () => {
    const { ipc, invoke, logger } = setup();
    ipc.handleInvoke(InvokeChannel.TerminalDetach, null, () => {
      throw new ClientNotFoundError('abc');
    });
    ipc.handleInvoke(InvokeChannel.TerminalAttach, null, async () => {
      throw new SessionNotFoundError('termhub_x');
    });
    await expect(invoke(InvokeChannel.TerminalDetach, trusted)).resolves.toEqual({
      ok: false,
      error: { code: 'CLIENT_NOT_FOUND', message: 'Unknown terminal client: abc' },
    });
    await expect(invoke(InvokeChannel.TerminalAttach, trusted)).resolves.toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_FOUND' },
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('maps unknown errors to INTERNAL_ERROR without message or stack, and logs them', async () => {
    const { ipc, invoke, logger } = setup();
    ipc.handleInvoke(InvokeChannel.SessionsList, null, () => {
      throw new Error('secret internal detail');
    });
    const result = await invoke(InvokeChannel.SessionsList, trusted);
    expect(result).toEqual({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Internal error' } });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('at ');
    expect(logger.error).toHaveBeenCalledOnce();
  });
});

describe('onSend', () => {
  it('calls the handler with parsed input for trusted senders', () => {
    const { ipc, send } = setup();
    const handler = vi.fn();
    ipc.onSend(SendChannel.TerminalWrite, schema, handler);
    send(SendChannel.TerminalWrite, trusted, { n: 1 });
    expect(handler).toHaveBeenCalledWith({ n: 1 }, trusted);
  });

  it('drops messages from untrusted senders', () => {
    const { ipc, send, logger } = setup();
    const handler = vi.fn();
    ipc.onSend(SendChannel.TerminalWrite, schema, handler);
    send(SendChannel.TerminalWrite, untrusted, { n: 1 });
    expect(handler).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('ignored message from untrusted sender', {
      channel: SendChannel.TerminalWrite,
    });
  });

  it('drops invalid messages without echoing them', () => {
    const { ipc, send, logger } = setup();
    const handler = vi.fn();
    ipc.onSend(SendChannel.TerminalResize, schema, handler);
    send(SendChannel.TerminalResize, trusted, { n: 'typed secret' });
    expect(handler).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('typed secret');
  });

  it('contains handler exceptions', () => {
    const { ipc, send, logger } = setup();
    ipc.onSend(SendChannel.TerminalWrite, schema, () => {
      throw new Error('boom');
    });
    expect(() => send(SendChannel.TerminalWrite, trusted, { n: 1 })).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith('message handler failed', expect.anything());
  });
});

describe('payload bounds and throwing validation (Phase 9, L1)', () => {
  function nestedLayout(depth: number): unknown {
    let node: unknown = { type: 'pane', paneId: 'p', target: { kind: 'empty' } };
    for (let i = 0; i < depth; i += 1) {
      node = { type: 'split', direction: 'row', ratio: 0.5, first: node, second: { type: 'pane', paneId: `q${i}`, target: { kind: 'empty' } } };
    }
    return { layout: { version: 1, tabs: [{ id: 't', root: node, activePaneId: 'p' }], activeTabId: 't' } };
  }

  it('checkPayloadBounds: depth and node count, iterative (no stack overflow)', async () => {
    const { checkPayloadBounds } = await import('./ipc-helper');
    expect(checkPayloadBounds({ a: [1, { b: 'x' }] })).toBeNull();
    expect(checkPayloadBounds('x'.repeat(1024 * 1024))).toBeNull();
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i += 1) deep = [deep];
    expect(checkPayloadBounds(deep)).toBe('Payload too deeply nested');
    expect(checkPayloadBounds(new Array(50_000).fill(0))).toBe('Payload too large');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(checkPayloadBounds(cyclic)).not.toBeNull();
    expect(checkPayloadBounds({ a: { b: 1 } }, { maxDepth: 1, maxNodes: 10 })).toBe('Payload too deeply nested');
  });

  it('a deeply nested workspace layout is a VALIDATION_ERROR IpcResult (real schema, no throw)', async () => {
    const { SaveWorkspaceLayoutRequestSchema } = await import('@termhub/shared');
    const { ipc, invoke, logger } = setup();
    const handler = vi.fn();
    ipc.handleInvoke(InvokeChannel.WorkspaceSaveLayout, SaveWorkspaceLayoutRequestSchema, handler);
    for (const depth of [1_000, 20_000]) {
      await expect(invoke(InvokeChannel.WorkspaceSaveLayout, trusted, nestedLayout(depth))).resolves.toEqual({
        ok: false,
        error: { code: 'VALIDATION_ERROR', message: 'Payload too deeply nested' },
      });
    }
    // A legitimate (small) layout still goes through.
    await expect(invoke(InvokeChannel.WorkspaceSaveLayout, trusted, nestedLayout(1))).resolves.toEqual({ ok: true, data: undefined });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a throwing schema becomes VALIDATION_ERROR, logged with the channel only (never the payload)', async () => {
    const { ipc, invoke, send, logger } = setup();
    const throwing = z.unknown().superRefine(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    const handler = vi.fn();
    ipc.handleInvoke(InvokeChannel.WorkspaceSaveLayout, throwing, handler);
    ipc.onSend(SendChannel.TerminalWrite, throwing, handler);
    await expect(invoke(InvokeChannel.WorkspaceSaveLayout, trusted, { secret: 'TOKEN-123' })).resolves.toEqual({
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid payload' },
    });
    send(SendChannel.TerminalWrite, trusted, { secret: 'TOKEN-123' });
    expect(handler).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('payload validation threw', { channel: InvokeChannel.WorkspaceSaveLayout, error: 'RangeError' });
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('TOKEN-123');
  });

  it('drops a too deeply nested send payload', async () => {
    const { ipc, send, logger } = setup();
    const handler = vi.fn();
    ipc.onSend(SendChannel.TerminalAck, z.unknown(), handler);
    let deep: unknown = 1;
    for (let i = 0; i < 10_000; i += 1) deep = { d: deep };
    send(SendChannel.TerminalAck, trusted, deep);
    expect(handler).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('ignored invalid message', {
      channel: SendChannel.TerminalAck,
      issues: 'Payload too deeply nested',
    });
  });
});
