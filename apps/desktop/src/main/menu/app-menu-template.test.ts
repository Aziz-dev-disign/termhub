import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { MENU_COMMANDS } from '@termhub/shared/constants';
import {
  buildAppMenuTemplate,
  CLOSE_PANE_MENU_ITEM_ID,
  commandMenuItemId,
  QUIT_MENU_ITEM_ID,
} from './app-menu-template';

/**
 * macOS default accelerators of the roles Electron applies when an item has
 * no explicit accelerator (electron/lib/browser/api/menu-item-roles.ts).
 * Roles absent here have no default accelerator.
 */
const ROLE_DEFAULT_ACCELERATORS: Record<string, string> = {
  undo: 'CommandOrControl+Z',
  redo: 'Shift+CommandOrControl+Z',
  cut: 'CommandOrControl+X',
  copy: 'CommandOrControl+C',
  paste: 'CommandOrControl+V',
  pasteAndMatchStyle: 'Shift+Option+CommandOrControl+V',
  selectAll: 'CommandOrControl+A',
  reload: 'CommandOrControl+R',
  forceReload: 'Shift+CommandOrControl+R',
  toggleDevTools: 'Alt+Command+I',
  togglefullscreen: 'Control+Command+F',
  minimize: 'CommandOrControl+M',
  close: 'CommandOrControl+W',
  hide: 'Command+H',
  hideOthers: 'Command+Alt+H',
  quit: 'CommandOrControl+Q',
  resetZoom: 'CommandOrControl+0',
  zoomIn: 'CommandOrControl+Plus',
  zoomOut: 'CommandOrControl+-',
};

/** Canonical form: sorted modifiers + lower-case key ("cmd+shift+k"). */
function normalize(accelerator: string): string {
  const MOD: Record<string, string> = {
    cmd: 'cmd', command: 'cmd', cmdorctrl: 'cmd', commandorcontrol: 'cmd', super: 'cmd', meta: 'cmd',
    ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', shift: 'shift',
  };
  const parts = accelerator.split('+').map((p) => p.trim().toLowerCase());
  const key = parts.pop() ?? '';
  const mods = [...new Set(parts.map((p) => MOD[p] ?? p))].sort();
  return [...mods, key === 'comma' ? ',' : key].join('+');
}

function flatten(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flatten(item.submenu) : [])]);
}

/** Every accelerator the built menu would register (explicit or role default). */
function effectiveAccelerators(items: MenuItemConstructorOptions[]): string[] {
  return flatten(items)
    .map((item) => item.accelerator ?? (item.role ? ROLE_DEFAULT_ACCELERATORS[item.role] : undefined))
    .filter((acc): acc is string => typeof acc === 'string')
    .map(normalize);
}

const RENDERER_OWNED = [
  'Cmd+N', 'Cmd+Shift+N', 'Cmd+K', 'Cmd+Shift+K', 'Cmd+D', 'Cmd+Shift+D',
  ...Array.from({ length: 9 }, (_, i) => `Cmd+${i + 1}`),
  'Cmd+,', 'Cmd+T', 'Cmd+F', 'Cmd+G',
  'Cmd+Shift+[', 'Cmd+Shift+]', 'Cmd+Alt+Left', 'Cmd+Alt+Right', 'Cmd+Alt+Up', 'Cmd+Alt+Down',
].map(normalize);

function build(isDev: boolean) {
  const sendCommand = vi.fn();
  const requestQuit = vi.fn();
  const template = buildAppMenuTemplate({ appName: 'TermHub', isDev, sendCommand, requestQuit });
  return { template, sendCommand, requestQuit };
}

describe('application menu template', () => {
  it.each([false, true])('declares no renderer-owned accelerator (isDev=%s)', (isDev) => {
    const accelerators = effectiveAccelerators(build(isDev).template);
    for (const owned of RENDERER_OWNED) expect(accelerators).not.toContain(owned);
    // No accelerator is registered twice.
    expect(new Set(accelerators).size).toBe(accelerators.length);
  });

  it('Cmd+W closes the pane through a menu:command, the window closes with Cmd+Shift+W', () => {
    const { template, sendCommand } = build(false);
    const items = flatten(template);
    const closePane = items.find((item) => item.id === CLOSE_PANE_MENU_ITEM_ID);
    expect(closePane).toMatchObject({ label: 'Close Pane', accelerator: 'CmdOrCtrl+W' });
    expect(closePane?.role).toBeUndefined();
    closePane?.click?.({} as never, undefined, {} as never);
    expect(sendCommand).toHaveBeenCalledWith('close-pane', undefined);

    const closeWindow = items.find((item) => item.role === 'close');
    expect(closeWindow?.accelerator).toBe('CmdOrCtrl+Shift+W');
    expect(effectiveAccelerators(template).filter((acc) => acc === normalize('Cmd+W'))).toHaveLength(1);
  });

  it('Cmd+Q asks Main to quit through a custom item (no quit role: the confirmation is only for this action)', () => {
    const { template, requestQuit, sendCommand } = build(false);
    const items = flatten(template);
    expect(items.some((item) => item.role === 'quit')).toBe(false);
    const quit = items.find((item) => item.id === QUIT_MENU_ITEM_ID);
    expect(quit).toMatchObject({ label: 'Quit TermHub', accelerator: 'CmdOrCtrl+Q' });
    expect(quit?.role).toBeUndefined();
    quit?.click?.({} as never, undefined, {} as never);
    expect(requestQuit).toHaveBeenCalledTimes(1);
    expect(sendCommand).not.toHaveBeenCalled();
    expect(effectiveAccelerators(template).filter((acc) => acc === normalize('Cmd+Q'))).toHaveLength(1);
  });

  it('has the expected menus and roles', () => {
    const { template } = build(false);
    expect(template.map((menu) => menu.label)).toEqual(['TermHub', 'File', 'Edit', 'View', 'Window', 'Help']);
    expect(template[5]!.role).toBe('help');
    const roles = (index: number) =>
      (template[index]!.submenu as MenuItemConstructorOptions[]).map((item) => item.role ?? item.type ?? item.id ?? item.label);
    expect(roles(0)).toEqual([
      'about', 'separator', 'menu-settings', 'separator', 'hide', 'hideOthers', 'unhide', 'separator', 'quit',
    ]);
    // Product name in the labels, never the dev bundle name ("Electron").
    const labels = (template[0]!.submenu as MenuItemConstructorOptions[]).map((item) => item.label).filter(Boolean);
    expect(labels).toEqual(['About TermHub', 'Settings…', 'Hide TermHub', 'Quit TermHub']);
    expect(roles(1)).toEqual([
      'menu-new-session', 'menu-new-project', 'menu-new-tab', 'separator', 'close-pane', 'close',
    ]);
    expect(roles(2)).toEqual([
      'undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll',
      'separator', 'menu-find', 'menu-clear-terminal',
    ]);
    expect(roles(3)).toEqual([
      'menu-palette', 'separator', 'menu-split-right', 'menu-split-down', 'separator',
      'menu-next-tab', 'menu-previous-tab', 'Move Focus', 'separator', 'togglefullscreen',
    ]);
    expect(roles(4)).toEqual(['minimize', 'zoom', 'separator', 'front']);
    expect(roles(5)).toEqual(['menu-keyboard-shortcuts']);
  });

  it('every menu command has exactly one item, which forwards it and declares no accelerator', () => {
    const { template, sendCommand } = build(false);
    const items = flatten(template);
    const window = { id: 7 } as never;
    for (const command of MENU_COMMANDS) {
      const id = command === 'close-pane' ? CLOSE_PANE_MENU_ITEM_ID : commandMenuItemId(command);
      const matching = items.filter((item) => item.id === id);
      expect(matching, command).toHaveLength(1);
      const item = matching[0]!;
      expect(item.role, command).toBeUndefined();
      if (command !== 'close-pane') expect(item.accelerator, command).toBeUndefined();
      sendCommand.mockClear();
      item.click?.({} as never, window, {} as never);
      expect(sendCommand, command).toHaveBeenCalledExactlyOnceWith(command, window);
    }
    // Every forwarding item is a known command (no stray `menu-*` id).
    const forwarding = items.filter((item) => item.id?.startsWith('menu-'));
    expect(forwarding).toHaveLength(MENU_COMMANDS.length - 1);
  });

  it('only Close Pane, Close Window and Quit declare an explicit accelerator', () => {
    for (const isDev of [false, true]) {
      const explicit = flatten(build(isDev).template)
        .filter((item) => item.accelerator !== undefined)
        .map((item) => item.id ?? item.role);
      expect(explicit.sort()).toEqual(['close', 'close-pane', 'quit']);
    }
  });

  it('reload / devtools only in development', () => {
    const roles = (isDev: boolean) => flatten(build(isDev).template).map((item) => item.role);
    expect(roles(false)).not.toContain('reload');
    expect(roles(false)).not.toContain('toggleDevTools');
    expect(roles(true)).toEqual(expect.arrayContaining(['reload', 'toggleDevTools', 'togglefullscreen']));
  });
});
