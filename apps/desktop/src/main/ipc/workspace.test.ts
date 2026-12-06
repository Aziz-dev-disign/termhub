import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel, MAX_PANES_PER_TAB, MAX_WORKSPACE_TABS, type LayoutNode } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { DatabaseUnavailableError } from '../services/errors';
import type { WorkspaceService } from '../services/workspace-service';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerWorkspaceHandlers } from './workspace';

const SID = '3b241101-e2bb-4255-8caf-4136c566a962';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const workspace = { get: vi.fn(), selectProject: vi.fn(), selectSession: vi.fn(), saveLayout: vi.fn() };
  registerWorkspaceHandlers(ipc as unknown as MainIpcRegistrar, {
    workspace: workspace as unknown as WorkspaceService,
  } as AppContext);
  const save = (payload: unknown) =>
    handlers.get(InvokeChannel.WorkspaceSaveLayout)!({ sender: { id: 1 } }, payload) as Promise<{
      ok: boolean;
      data?: unknown;
      error?: { code: string; message: string };
    }>;
  return { workspace, save, logger };
}

const pane = (paneId: string, target: object = { kind: 'empty' }) => ({ type: 'pane', paneId, target });
const tab = (id: string, root: object, activePaneId: string) => ({ id, root, activePaneId });
const layout = (tabs: object[], activeTabId: string | null) => ({ version: 1, tabs, activeTabId });
const valid = layout([tab('t1', pane('p1', { kind: 'session', sessionId: SID }), 'p1')], 't1');

function chain(count: number): LayoutNode {
  let node: LayoutNode = { type: 'pane', paneId: 'q0', target: { kind: 'empty' } };
  for (let i = 1; i < count; i += 1) {
    node = { type: 'split', direction: 'row', ratio: 0.5, first: node, second: { type: 'pane', paneId: `q${i}`, target: { kind: 'empty' } } };
  }
  return node;
}

describe('workspace:save-layout', () => {
  it('forwards a valid layout and returns ok(undefined)', async () => {
    const { workspace, save } = setup();
    await expect(save({ layout: valid })).resolves.toEqual({ ok: true, data: undefined });
    expect(workspace.saveLayout).toHaveBeenCalledWith(valid);
  });

  it('accepts an empty workspace', async () => {
    const { save } = setup();
    await expect(save({ layout: layout([], null) })).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ['no payload', undefined],
    ['no layout', {}],
    ['wrong version', { layout: { ...valid, version: 2 } }],
    ['activeTabId with no tabs', { layout: layout([], 't1') }],
    ['null activeTabId with tabs', { layout: { ...valid, activeTabId: null } }],
    ['unknown activeTabId', { layout: { ...valid, activeTabId: 'zz' } }],
    ['activePaneId not in tab', { layout: layout([tab('t1', pane('p1'), 'p9')], 't1') }],
    ['duplicate pane id', { layout: layout([tab('t1', pane('p1'), 'p1'), tab('t2', pane('p1'), 'p1')], 't1') }],
    ['tab id equals pane id', { layout: layout([tab('x', pane('x'), 'x')], 'x') }],
    [
      'same session in two panes',
      {
        layout: layout(
          [tab('t1', pane('p1', { kind: 'session', sessionId: SID }), 'p1'), tab('t2', pane('p2', { kind: 'session', sessionId: SID }), 'p2')],
          't1',
        ),
      },
    ],
    ['too many panes', { layout: layout([tab('t1', chain(MAX_PANES_PER_TAB + 1), 'q0')], 't1') }],
    [
      'too many tabs',
      { layout: layout(Array.from({ length: MAX_WORKSPACE_TABS + 1 }, (_, i) => tab(`t${i}`, pane(`p${i}`), `p${i}`)), 't0') },
    ],
    ['ratio out of bounds', { layout: layout([tab('t1', { type: 'split', direction: 'row', ratio: 0.99, first: pane('a'), second: pane('b') }, 'a')], 't1') }],
    ['bad direction', { layout: layout([tab('t1', { type: 'split', direction: 'diag', ratio: 0.5, first: pane('a'), second: pane('b') }, 'a')], 't1') }],
    ['invalid session id', { layout: layout([tab('t1', pane('p1', { kind: 'session', sessionId: '../etc' }), 'p1')], 't1') }],
    ['tmux name injection', { layout: layout([tab('t1', pane('p1', { kind: 'unlinked', tmuxName: 'termhub_a;kill-server' }), 'p1')], 't1') }],
    ['id with forbidden chars', { layout: layout([tab('t 1', pane('p1'), 'p1')], 't 1') }],
    ['unknown target kind', { layout: layout([tab('t1', pane('p1', { kind: 'command', command: 'rm -rf ~' }), 'p1')], 't1') }],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, payload) => {
    const { workspace, save } = setup();
    const result = await save(payload);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(result.error?.message).not.toContain('kill-server');
    expect(result.error?.message).not.toContain('rm -rf');
    expect(workspace.saveLayout).not.toHaveBeenCalled();
  });

  it('untrusted sender -> FORBIDDEN_SENDER', async () => {
    const { workspace, save } = setup(false);
    await expect(save({ layout: valid })).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    expect(workspace.saveLayout).not.toHaveBeenCalled();
  });

  it('database unavailable -> DATABASE_UNAVAILABLE', async () => {
    const { workspace, save } = setup();
    workspace.saveLayout.mockImplementationOnce(() => {
      throw new DatabaseUnavailableError();
    });
    await expect(save({ layout: valid })).resolves.toMatchObject({ ok: false, error: { code: 'DATABASE_UNAVAILABLE' } });
  });
});
