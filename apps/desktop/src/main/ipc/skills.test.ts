import { describe, expect, it, vi } from 'vitest';
import { EventChannel, InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import type { SkillsInvalidatedSender, SkillsService } from '../services/skills-service';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerSkillsHandlers } from './skills';

const PID = '3b241101-e2bb-4255-8caf-4136c566a962';
const SCAN = '9c858901-8a57-4791-81fe-4c455b099bc9';
type Listener = (event: unknown, ...args: unknown[]) => unknown;
type Result = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

interface FakeSender {
  id: number;
  once: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  isDestroyed: () => boolean;
  destroyed: boolean;
}

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const service = {
    list: vi.fn(async () => ({ state: 'error', projectId: null, message: 'x', checkedAt: 1 })),
    read: vi.fn(async () => ({ kind: 'stale', scanId: SCAN, entryId: 'k0', fingerprint: 'f', checkedAt: 1 })),
    reveal: vi.fn(async () => undefined),
    watch: vi.fn(async (_req: unknown, _id: number, _send: SkillsInvalidatedSender) => undefined),
    releaseSender: vi.fn(),
  };
  registerSkillsHandlers(ipc as unknown as MainIpcRegistrar, { skills: service as unknown as SkillsService } as AppContext);
  const destroyed = new Map<number, () => void>();
  const senders = new Map<number, FakeSender>();
  const senderFor = (id: number): FakeSender => {
    let sender = senders.get(id);
    if (!sender) {
      const created: FakeSender = {
        id,
        once: vi.fn((event: string, cb: () => void) => void (event === 'destroyed' && destroyed.set(id, cb))),
        send: vi.fn(),
        destroyed: false,
        isDestroyed: () => created.destroyed,
      };
      sender = created;
      senders.set(id, sender);
    }
    return sender;
  };
  const invoke = (channel: string, payload: unknown, senderId = 1) =>
    handlers.get(channel)!({ sender: senderFor(senderId) }, payload) as Promise<Result>;
  return { service, invoke, destroyed, senderFor, handlers };
}

const IDS = { scanId: SCAN, entryId: 'k0' };

describe('skills IPC', () => {
  it('registers the four channels', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual(
      [InvokeChannel.SkillsList, InvokeChannel.SkillsRead, InvokeChannel.SkillsReveal, InvokeChannel.SkillsWatch].sort(),
    );
  });

  it('routes list, read (with the sender id), reveal and watch', async () => {
    const { service, invoke } = setup();
    await expect(invoke(InvokeChannel.SkillsList, { projectId: null })).resolves.toMatchObject({ ok: true });
    expect(service.list).toHaveBeenCalledWith({ projectId: null });
    await invoke(InvokeChannel.SkillsList, { projectId: PID, force: true });
    expect(service.list).toHaveBeenLastCalledWith({ projectId: PID, force: true });
    await expect(invoke(InvokeChannel.SkillsRead, IDS, 7)).resolves.toMatchObject({ ok: true, data: { kind: 'stale' } });
    expect(service.read).toHaveBeenCalledWith(IDS, 7);
    await expect(invoke(InvokeChannel.SkillsReveal, IDS)).resolves.toEqual({ ok: true, data: undefined });
    expect(service.reveal).toHaveBeenCalledWith(IDS);
    await expect(invoke(InvokeChannel.SkillsWatch, { active: true, projectId: PID }, 4)).resolves.toEqual({
      ok: true,
      data: undefined,
    });
    expect(service.watch).toHaveBeenCalledWith({ active: true, projectId: PID }, 4, expect.any(Function));
  });

  it('the watch sender posts skills:invalidated to that window only, never to a destroyed one', async () => {
    const { service, invoke, senderFor } = setup();
    await invoke(InvokeChannel.SkillsWatch, { active: true, projectId: null }, 4);
    const send = service.watch.mock.calls[0]![2];
    send({ projectId: null, at: 5 });
    expect(senderFor(4).send).toHaveBeenCalledWith(EventChannel.SkillsInvalidated, { projectId: null, at: 5 });
    senderFor(4).destroyed = true;
    send({ projectId: null, at: 6 });
    expect(senderFor(4).send).toHaveBeenCalledTimes(1);
  });

  it('a destroyed window releases its read and watchers (listener registered once per window)', async () => {
    const { service, invoke, destroyed, senderFor } = setup();
    await invoke(InvokeChannel.SkillsRead, IDS, 3);
    await invoke(InvokeChannel.SkillsWatch, { active: true, projectId: null }, 3);
    await invoke(InvokeChannel.SkillsRead, IDS, 3);
    expect(senderFor(3).once).toHaveBeenCalledTimes(1);
    destroyed.get(3)?.();
    expect(service.releaseSender).toHaveBeenCalledWith(3);
  });

  it.each([
    [InvokeChannel.SkillsList, { projectId: null, path: '/Users/me/.claude/skills' }],
    [InvokeChannel.SkillsList, { projectId: '/Users/me/project' }],
    [InvokeChannel.SkillsList, { projectId: '../..' }],
    [InvokeChannel.SkillsList, {}],
    [InvokeChannel.SkillsList, { projectId: null, force: 'yes' }],
    [InvokeChannel.SkillsRead, { ...IDS, path: '/Users/me/.codex/auth.json' }],
    [InvokeChannel.SkillsRead, { scanId: SCAN, entryId: '../SKILL.md' }],
    [InvokeChannel.SkillsRead, { scanId: SCAN, entryId: '/etc/passwd' }],
    [InvokeChannel.SkillsRead, { scanId: SCAN, entryId: 'k123456' }],
    [InvokeChannel.SkillsRead, { scanId: '/Users/me', entryId: 'k0' }],
    [InvokeChannel.SkillsRead, { scanId: SCAN }],
    [InvokeChannel.SkillsReveal, { ...IDS, path: '/Users/me/SKILL.md' }],
    [InvokeChannel.SkillsReveal, { scanId: SCAN, entryId: '../SKILL.md' }],
    [InvokeChannel.SkillsReveal, { entryId: 'k0' }],
    [InvokeChannel.SkillsWatch, { active: true, projectId: null, roots: ['/'] }],
    [InvokeChannel.SkillsWatch, { active: true, projectId: null, path: '/Users' }],
    [InvokeChannel.SkillsWatch, { active: true }],
    [InvokeChannel.SkillsWatch, { active: 'yes', projectId: null }],
    [InvokeChannel.SkillsWatch, { active: true, projectId: '/Users/me/project' }],
    [InvokeChannel.SkillsWatch, null],
  ])('%s rejects %j with VALIDATION_ERROR (never reaching the service)', async (channel, payload) => {
    const { service, invoke } = setup();
    const result = await invoke(channel, payload);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    for (const fn of [service.list, service.read, service.reveal, service.watch]) expect(fn).not.toHaveBeenCalled();
  });

  it('rejects an untrusted sender on every channel', async () => {
    const { service, invoke } = setup(false);
    for (const [channel, payload] of [
      [InvokeChannel.SkillsList, { projectId: null }],
      [InvokeChannel.SkillsRead, IDS],
      [InvokeChannel.SkillsReveal, IDS],
      [InvokeChannel.SkillsWatch, { active: true, projectId: null }],
    ] as const) {
      expect(await invoke(channel, payload)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    }
    for (const fn of [service.list, service.read, service.reveal, service.watch]) expect(fn).not.toHaveBeenCalled();
  });

  it('maps service errors to typed failures (STALE_SCAN, OUTSIDE_SKILL_ROOT, NOT_ON_DISK)', async () => {
    const { service, invoke } = setup();
    const { StaleScanError, OutsideSkillRootError, NotOnDiskError } = await import('../services/errors');
    service.read.mockRejectedValueOnce(new StaleScanError());
    expect(await invoke(InvokeChannel.SkillsRead, IDS)).toMatchObject({ ok: false, error: { code: 'STALE_SCAN' } });
    service.reveal.mockRejectedValueOnce(new OutsideSkillRootError());
    expect(await invoke(InvokeChannel.SkillsReveal, IDS)).toMatchObject({ ok: false, error: { code: 'OUTSIDE_SKILL_ROOT' } });
    service.reveal.mockRejectedValueOnce(new NotOnDiskError());
    expect(await invoke(InvokeChannel.SkillsReveal, IDS)).toMatchObject({ ok: false, error: { code: 'NOT_ON_DISK' } });
  });
});
