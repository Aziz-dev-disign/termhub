import { describe, expect, it, vi } from 'vitest';
import type { MenuCommandEvent, TermHubApi } from '@termhub/shared';

type Handler = (event: unknown, payload: unknown) => void;

const exposed: { api?: TermHubApi } = {};
const listeners = new Map<string, Set<Handler>>();
const invoke = vi.fn(async () => ({ ok: true, data: undefined }));

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: TermHubApi) => {
      if (key === 'termhub') exposed.api = api;
    },
  },
  ipcRenderer: {
    invoke,
    send: vi.fn(),
    on: (channel: string, handler: Handler) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel)!.add(handler);
    },
    removeListener: (channel: string, handler: Handler) => listeners.get(channel)?.delete(handler),
  },
}));

await import('./index');
const api = exposed.api!;

describe('preload Phase 6 API', () => {
  it('workspace.saveLayout invokes workspace:save-layout with the request', async () => {
    const req = { layout: { version: 1 as const, tabs: [], activeTabId: null } };
    await api.workspace.saveLayout(req);
    expect(invoke).toHaveBeenCalledWith('workspace:save-layout', req);
  });

  it('menu.onCommand forwards the payload only and removes its listener on unsubscribe', () => {
    const received: MenuCommandEvent[] = [];
    const unsubscribe = api.menu.onCommand((event) => received.push(event));
    const handlers = listeners.get('menu:command')!;
    expect(handlers.size).toBe(1);
    for (const handler of handlers) handler({ sender: 'ipc-event' }, { command: 'close-pane' });
    expect(received).toEqual([{ command: 'close-pane' }]);
    unsubscribe();
    expect(handlers.size).toBe(0);
  });
});

describe('preload Phase 7 API', () => {
  it('git.status invokes git:status with the request only', async () => {
    const req = { projectId: '3b241101-e2bb-4255-8caf-4136c566a962', force: true };
    await api.git.status(req);
    expect(invoke).toHaveBeenLastCalledWith('git:status', req);
  });
});

describe('preload Agent Intelligence phase 1 API (changes)', () => {
  const ids = {
    projectId: '3b241101-e2bb-4255-8caf-4136c566a962',
    scanId: '9c858901-8a57-4791-81fe-4c455b099bc9',
    entryId: 'e0',
  };
  it.each([
    ['list', 'changes:list', { projectId: ids.projectId, force: true }],
    ['diff', 'changes:diff', ids],
    ['reveal', 'changes:reveal', ids],
  ] as const)('changes.%s invokes %s with the request only', async (method, channel, req) => {
    await (api.changes[method] as (r: typeof req) => Promise<unknown>)(req);
    expect(invoke).toHaveBeenLastCalledWith(channel, req);
  });
});

describe('preload Phase 8 API', () => {
  it('system.recoverDatabase invokes system:recover-database with the request only', async () => {
    const req = { confirm: true as const };
    await api.system.recoverDatabase(req);
    expect(invoke).toHaveBeenLastCalledWith('system:recover-database', req);
  });
});

describe('preload Phase 10 API', () => {
  it('system.recheckTmux / getImportCandidate invoke their channel without payload', async () => {
    await api.system.recheckTmux();
    expect(invoke).toHaveBeenLastCalledWith('system:recheck-tmux');
    await api.system.getImportCandidate();
    expect(invoke).toHaveBeenLastCalledWith('system:get-import-candidate');
  });

  it('system.importDevData invokes system:import-dev-data with the request only', async () => {
    const req = { confirm: true as const };
    await api.system.importDevData(req);
    expect(invoke).toHaveBeenLastCalledWith('system:import-dev-data', req);
  });
});

describe('preload Phase 8 review fix API', () => {
  it('records.listUnreadable invokes records:list-unreadable without payload', async () => {
    await api.records.listUnreadable();
    expect(invoke).toHaveBeenLastCalledWith('records:list-unreadable');
  });

  it('records.deleteUnreadable invokes records:delete-unreadable with the request only', async () => {
    const req = { table: 'sessions' as const, id: 's1', confirm: true as const };
    await api.records.deleteUnreadable(req);
    expect(invoke).toHaveBeenLastCalledWith('records:delete-unreadable', req);
  });
});

describe('preload update notice API (post-MVP)', () => {
  it('updates.getStatus / checkNow invoke their channel without payload', async () => {
    await api.updates.getStatus();
    expect(invoke).toHaveBeenLastCalledWith('updates:get-status');
    await api.updates.checkNow();
    expect(invoke).toHaveBeenLastCalledWith('updates:check-now');
  });

  it('updates.setEnabled invokes updates:set-enabled with the request only', async () => {
    const req = { enabled: false };
    await api.updates.setEnabled(req);
    expect(invoke).toHaveBeenLastCalledWith('updates:set-enabled', req);
  });

  it('updates.onChanged forwards the payload only and removes its listener on unsubscribe', () => {
    const received: unknown[] = [];
    const unsubscribe = api.updates.onChanged((status) => received.push(status));
    const handlers = listeners.get('updates:changed')!;
    expect(handlers.size).toBe(1);
    for (const handler of handlers) handler({ sender: 'ipc-event' }, { state: 'idle' });
    expect(received).toEqual([{ state: 'idle' }]);
    unsubscribe();
    expect(handlers.size).toBe(0);
  });
});

describe('preload Settings lot 2 appearance API', () => {
  const projectId = '3b241101-e2bb-4255-8caf-4136c566a962';
  it('appearance.getState invokes appearance:get-state without payload', async () => {
    await api.appearance.getState();
    expect(invoke).toHaveBeenLastCalledWith('appearance:get-state');
  });

  it.each([
    ['setGlobal', 'appearance:set-global', { patch: { fontSize: 14 } }],
    ['setBehavior', 'appearance:set-behavior', { patch: { copyOnSelection: true } }],
    ['setProject', 'appearance:set-project', { projectId, overrides: { themeId: 'nord' } }],
    ['setSession', 'appearance:set-session', { sessionId: projectId, overrides: {} }],
    ['deleteTheme', 'appearance:delete-theme', { themeId: 'mine', replacementThemeId: 'termhub' }],
    ['exportTheme', 'appearance:export-theme', { themeId: 'nord' }],
  ] as const)('appearance.%s invokes %s with the request only', async (method, channel, req) => {
    await (api.appearance[method] as (r: unknown) => Promise<unknown>)(req);
    expect(invoke).toHaveBeenLastCalledWith(channel, req);
  });

  it('appearance.saveTheme invokes appearance:save-theme with the request only', async () => {
    const req = { theme: { id: 'x' } as never, replace: false };
    await api.appearance.saveTheme(req);
    expect(invoke).toHaveBeenLastCalledWith('appearance:save-theme', req);
  });

  it('appearance.onChanged forwards the payload only and removes its listener on unsubscribe', () => {
    const received: unknown[] = [];
    const unsubscribe = api.appearance.onChanged((state) => received.push(state));
    const handlers = listeners.get('appearance:changed')!;
    expect(handlers.size).toBe(1);
    for (const handler of handlers) handler({ sender: 'ipc-event' }, { global: {} });
    expect(received).toEqual([{ global: {} }]);
    unsubscribe();
    expect(handlers.size).toBe(0);
  });
});

describe('preload Settings lot 3 general API', () => {
  it('general.getState / openLoginItemsSettings invoke their channel without payload', async () => {
    await api.general.getState();
    expect(invoke).toHaveBeenLastCalledWith('general:get-state');
    await api.general.openLoginItemsSettings();
    expect(invoke).toHaveBeenLastCalledWith('general:open-login-items-settings');
  });

  it.each([
    ['setPreferences', 'general:set-preferences', { patch: { confirmBeforeQuit: false } }],
    ['setLaunchAtLogin', 'general:set-launch-at-login', { enabled: true }],
  ] as const)('general.%s invokes %s with the request only', async (method, channel, req) => {
    await (api.general[method] as (r: unknown) => Promise<unknown>)(req);
    expect(invoke).toHaveBeenLastCalledWith(channel, req);
  });

  it('general.onChanged forwards the payload only and removes its listener on unsubscribe', () => {
    const received: unknown[] = [];
    const unsubscribe = api.general.onChanged((state) => received.push(state));
    const handlers = listeners.get('general:changed')!;
    expect(handlers.size).toBe(1);
    for (const handler of handlers) handler({ sender: 'ipc-event' }, { preferences: {} });
    expect(received).toEqual([{ preferences: {} }]);
    unsubscribe();
    expect(handlers.size).toBe(0);
  });
});

describe('preload Settings lot 4 uiAppearance API', () => {
  it('uiAppearance.getState invokes ui-appearance:get-state without payload', async () => {
    await api.uiAppearance.getState();
    expect(invoke).toHaveBeenLastCalledWith('ui-appearance:get-state');
  });

  it('uiAppearance.set invokes ui-appearance:set with the request only', async () => {
    const req = { patch: { theme: 'light' as const, accentColor: '#55C58A' } };
    await api.uiAppearance.set(req);
    expect(invoke).toHaveBeenLastCalledWith('ui-appearance:set', req);
  });

  it('uiAppearance.onChanged forwards the payload only and removes its listener on unsubscribe', () => {
    const received: unknown[] = [];
    const unsubscribe = api.uiAppearance.onChanged((state) => received.push(state));
    const handlers = listeners.get('ui-appearance:changed')!;
    expect(handlers.size).toBe(1);
    const payload = { appearance: { theme: 'system' }, resolvedTheme: 'light' };
    for (const handler of handlers) handler({ sender: 'ipc-event' }, payload);
    expect(received).toEqual([payload]);
    unsubscribe();
    expect(handlers.size).toBe(0);
  });
});

describe('preload Settings lot 5 workspacePreferences API', () => {
  it('workspacePreferences.get invokes workspace-preferences:get without payload', async () => {
    await api.workspacePreferences.get();
    expect(invoke).toHaveBeenLastCalledWith('workspace-preferences:get');
  });

  it('workspacePreferences.set invokes workspace-preferences:set with the request only', async () => {
    const req = { patch: { liveTabs: 3, enabledAgents: { codex: false } } };
    await api.workspacePreferences.set(req);
    expect(invoke).toHaveBeenLastCalledWith('workspace-preferences:set', req);
  });

  it('workspacePreferences.onChanged forwards the payload only and removes its listener on unsubscribe', () => {
    const received: unknown[] = [];
    const unsubscribe = api.workspacePreferences.onChanged((prefs) => received.push(prefs));
    const handlers = listeners.get('workspace-preferences:changed')!;
    expect(handlers.size).toBe(1);
    const payload = {
      openSessionIn: 'current-pane',
      liveTabs: 2,
      defaultAgent: 'codex',
      enabledAgents: { 'claude-code': true, codex: true },
    };
    for (const handler of handlers) handler({ sender: 'ipc-event' }, payload);
    expect(received).toEqual([payload]);
    unsubscribe();
    expect(handlers.size).toBe(0);
  });
});

describe('preload Settings lot 6 language API', () => {
  it('language.getState invokes language:get-state without payload', async () => {
    await api.language.getState();
    expect(invoke).toHaveBeenLastCalledWith('language:get-state');
  });

  it('language.set invokes language:set with the request only', async () => {
    const req = { preference: 'fr' } as const;
    await api.language.set(req);
    expect(invoke).toHaveBeenLastCalledWith('language:set', req);
  });

  it('language.onChanged forwards the payload only and removes its listener on unsubscribe', () => {
    const received: unknown[] = [];
    const unsubscribe = api.language.onChanged((state) => received.push(state));
    const handlers = listeners.get('language:changed')!;
    expect(handlers.size).toBe(1);
    const payload = { preference: 'system', resolved: 'fr' };
    for (const handler of handlers) handler({ sender: 'ipc-event' }, payload);
    expect(received).toEqual([payload]);
    unsubscribe();
    expect(handlers.size).toBe(0);
  });
});
