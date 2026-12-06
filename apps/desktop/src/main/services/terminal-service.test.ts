import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventChannel } from '@termhub/shared';
import {
  SessionNotFoundError,
  type ClientExit,
  type Disposable,
  type ManagedTmuxSessionDetails,
  type TerminalClient,
  type TerminalEngine,
} from '@termhub/terminal-engine';
import { ClientNotFoundError } from './errors';
import { TerminalService, type ClientOwner } from './terminal-service';

let nextId = 0;

class FakeClient implements TerminalClient {
  readonly id = `client-${++nextId}`;
  readonly pid = 4242;
  readonly pause = vi.fn();
  readonly resume = vi.fn();
  readonly write = vi.fn();
  readonly resize = vi.fn();
  readonly detach = vi.fn(async () => undefined);
  private dataListeners = new Set<(d: string) => void>();
  private exitListeners = new Set<(e: ClientExit) => void>();
  constructor(readonly sessionName: string) {}
  onData(listener: (d: string) => void): Disposable {
    this.dataListeners.add(listener);
    return { dispose: () => this.dataListeners.delete(listener) };
  }
  onExit(listener: (e: ClientExit) => void): Disposable {
    this.exitListeners.add(listener);
    return { dispose: () => this.exitListeners.delete(listener) };
  }
  emitData(d: string): void {
    for (const l of this.dataListeners) l(d);
  }
  emitExit(e: ClientExit): void {
    for (const l of [...this.exitListeners]) l(e);
  }
}

function makeOwner(id: number) {
  const send = vi.fn<(channel: string, ...args: unknown[]) => void>();
  const owner: ClientOwner = { id, isDestroyed: () => false, send };
  return Object.assign(owner, { send });
}

function setup() {
  const clients: FakeClient[] = [];
  const engine = {
    attach: vi.fn(async (name: string) => {
      const c = new FakeClient(name);
      clients.push(c);
      return c;
    }),
    killSession: vi.fn(async () => undefined),
    getSessionDetails: vi.fn(),
    detachAll: vi.fn(async () => undefined),
  };
  const service = new TerminalService({
    createEngine: () => engine as unknown as TerminalEngine,
    // Synchronous flush per chunk to keep the arithmetic readable.
    batcher: { flushIntervalMs: 1, maxBufferedLength: 1 },
    flowControl: { highWatermark: 100, lowWatermark: 25 },
  });
  return { service, engine, clients };
}

const attachReq = (sessionName = 'termhub_a') => ({ sessionName, cols: 80, rows: 24 });

describe('TerminalService flow control', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('pauses past the high watermark (history prefill counted) and resumes below the low one', async () => {
    const { service, clients } = setup();
    const owner = makeOwner(1);
    const { clientId } = await service.attach(owner, attachReq());
    const client = clients[0]!;

    client.emitData('h'.repeat(60)); // history prefill arrives through the data stream
    client.emitData('x'.repeat(40));
    expect(client.pause).toHaveBeenCalledTimes(1);
    expect(owner.send).toHaveBeenCalledWith(EventChannel.TerminalData, { clientId, data: 'x'.repeat(40) });

    service.ack(owner, { clientId, bytes: 50 });
    expect(client.resume).not.toHaveBeenCalled();
    service.ack(owner, { clientId, bytes: 26 });
    expect(client.resume).toHaveBeenCalledTimes(1);
  });

  it('ignores acks from another renderer and for unknown clients', async () => {
    const { service, clients } = setup();
    const owner = makeOwner(1);
    const { clientId } = await service.attach(owner, attachReq());
    clients[0]!.emitData('x'.repeat(150));
    service.ack(makeOwner(2), { clientId, bytes: 150 });
    expect(() => service.ack(owner, { clientId: 'unknown', bytes: 10 })).not.toThrow();
    expect(clients[0]!.resume).not.toHaveBeenCalled();
  });

  it('resumes a paused client before detaching it, and forgets it', async () => {
    const { service, clients } = setup();
    const owner = makeOwner(1);
    const { clientId } = await service.attach(owner, attachReq());
    const client = clients[0]!;
    client.emitData('x'.repeat(150));
    await service.detach(owner, clientId);
    expect(client.resume).toHaveBeenCalledTimes(1);
    expect(client.resume.mock.invocationCallOrder[0]).toBeLessThan(client.detach.mock.invocationCallOrder[0]!);
    expect(() => service.write(owner, { clientId, data: 'x' })).toThrow(ClientNotFoundError);
  });

  it('releases flow state when the owner goes away', async () => {
    const { service, clients } = setup();
    const owner = makeOwner(1);
    await service.attach(owner, attachReq());
    clients[0]!.emitData('x'.repeat(150));
    await service.releaseOwner(1);
    expect(clients[0]!.resume).toHaveBeenCalledTimes(1);
    expect(clients[0]!.detach).toHaveBeenCalled();
  });
});

describe('TerminalService exit / kill / info', () => {
  it('forwards sessionAlive from the engine exit', async () => {
    const { service, clients } = setup();
    const owner = makeOwner(1);
    const { clientId } = await service.attach(owner, attachReq());
    clients[0]!.emitExit({ exitCode: 0, signal: null, sessionAlive: true });
    expect(owner.send).toHaveBeenCalledWith(EventChannel.TerminalExited, {
      clientId,
      sessionName: 'termhub_a',
      exitCode: 0,
      signal: null,
      sessionAlive: true,
    });
  });

  it('kills via the engine without detaching; attached clients exit naturally with sessionAlive=false', async () => {
    const { service, engine, clients } = setup();
    const owner = makeOwner(1);
    const { clientId } = await service.attach(owner, attachReq('termhub_a'));
    await service.attach(owner, attachReq('termhub_b'));
    const [a, b] = clients as [FakeClient, FakeClient];
    a.emitData('x'.repeat(150)); // paused

    await service.killSession('termhub_a');
    expect(engine.killSession).toHaveBeenCalledWith('termhub_a');
    expect(a.detach).not.toHaveBeenCalled();
    expect(a.resume).toHaveBeenCalledTimes(1); // so the paused PTY can see its exit
    expect(b.resume).not.toHaveBeenCalled();

    a.emitExit({ exitCode: 0, signal: null, sessionAlive: false });
    expect(owner.send).toHaveBeenCalledWith(
      EventChannel.TerminalExited,
      expect.objectContaining({ clientId, sessionAlive: false }),
    );
  });

  it('propagates engine errors from killSession', async () => {
    const { service, engine } = setup();
    engine.killSession.mockRejectedValueOnce(new SessionNotFoundError('gone'));
    await expect(service.killSession('termhub_x')).rejects.toBeInstanceOf(SessionNotFoundError);
  });

  it('maps session details to the IPC shape (owner-agnostic)', async () => {
    const { service, engine } = setup();
    const details: ManagedTmuxSessionDetails = {
      name: 'termhub_a',
      createdAt: 1,
      attachedClients: 2,
      windows: 1,
      activityAt: 3,
      panePid: 99,
      paneCurrentCommand: 'zsh',
      paneCurrentPath: '/tmp',
      paneDead: false,
      width: 80,
      height: 24,
    };
    engine.getSessionDetails.mockResolvedValueOnce({ ...details, extra: 'not forwarded' });
    await expect(service.getSessionInfo('termhub_a')).resolves.toEqual(details);
  });
});
