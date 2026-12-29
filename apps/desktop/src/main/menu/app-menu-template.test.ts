import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { MENU_COMMANDS } from '@termhub/shared/constants';
import type { Language } from '@termhub/shared/language';
import { MAIN_MESSAGES } from '../i18n';
import {
  buildAppMenuTemplate,
  CLOSE_PANE_MENU_ITEM_ID,
  commandMenuItemId,
  QUIT_MENU_ITEM_ID,
  withoutAcceleratorsOutsideMac,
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

function build(isDev: boolean, language: Language = 'en') {
  const sendCommand = vi.fn();
  const requestQuit = vi.fn();
  const m = MAIN_MESSAGES[language].menu;
  const template = buildAppMenuTemplate({ appName: 'TermHub', m, isDev, sendCommand, requestQuit, platform: 'darwin' });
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
    expect(labels).toEqual(['About TermHub', 'Settings…', 'Hide TermHub', 'Hide Others', 'Show All', 'Quit TermHub']);
    expect(roles(1)).toEqual([
      'menu-new-session', 'menu-new-project', 'menu-new-tab', 'separator', 'close-pane', 'close',
    ]);
    expect(roles(2)).toEqual([
      'undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll',
      'separator', 'menu-find', 'menu-clear-terminal',
    ]);
    expect(roles(3)).toEqual([
      'menu-palette', 'menu-open-changes', 'menu-open-skills', 'separator', 'menu-split-right', 'menu-split-down', 'separator',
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

  it('English labels (unchanged), including role items', () => {
    const items = flatten(build(true).template);
    const label = (id: string) => items.find((item) => (item.role ?? item.id) === id)?.label;
    expect(build(false).template.map((menu) => menu.label)).toEqual(['TermHub', 'File', 'Edit', 'View', 'Window', 'Help']);
    expect(label('menu-new-session')).toBe('New Session…');
    expect(label('close-pane')).toBe('Close Pane');
    expect(label('close')).toBe('Close Window');
    expect(label('copy')).toBe('Copy');
    expect(label('hideOthers')).toBe('Hide Others');
    expect(label('front')).toBe('Bring All to Front');
    expect(label('menu-keyboard-shortcuts')).toBe('Keyboard Shortcuts');
  });

  it('French: every visible item has a French label; ids, roles and accelerators are the same as in English', () => {
    for (const isDev of [false, true]) {
      const en = flatten(build(isDev, 'en').template);
      const fr = flatten(build(isDev, 'fr').template);
      const shape = (items: MenuItemConstructorOptions[]) =>
        items.map((item) => ({ id: item.id, role: item.role, type: item.type, accelerator: item.accelerator }));
      expect(shape(fr)).toEqual(shape(en));
      // Every non-separator item carries an explicit label (role defaults are English only).
      for (const item of fr.filter((i) => i.type !== 'separator')) expect(item.label, item.role ?? item.id).toBeTruthy();
    }
    const { template } = build(false, 'fr');
    expect(template.map((menu) => menu.label)).toEqual(['TermHub', 'Fichier', 'Édition', 'Présentation', 'Fenêtre', 'Aide']);
    const items = flatten(template);
    const label = (id: string) => items.find((item) => (item.role ?? item.id) === id)?.label;
    expect(label('about')).toBe('À propos de TermHub');
    expect(label('menu-settings')).toBe('Réglages…');
    expect(label('quit')).toBe('Quitter TermHub');
    expect(label('close-pane')).toBe('Fermer le volet');
    expect(label('menu-new-session')).toBe('Nouvelle session…');
    expect(label('menu-split-right')).toBe('Diviser à droite');
    expect(label('menu-palette')).toBe('Palette de commandes…');
    expect(label('copy')).toBe('Copier');
    expect(label('menu-keyboard-shortcuts')).toBe('Raccourcis clavier');
  });
});

describe('Windows / Linux menu: no accelerator may swallow a terminal key', () => {
  it.each(['win32', 'linux'] as const)('%s: no accelerator at all, role items do not register theirs, macOS-only roles are gone', (platform) => {
    const items = withoutAcceleratorsOutsideMac(build(true).template, platform);
    const flat = flatten(items);
    expect(flat.some((item) => item.accelerator !== undefined)).toBe(false);
    // copy / paste / selectAll / undo… would otherwise take Ctrl+C / Ctrl+V / Ctrl+A / Ctrl+Z from the shell.
    for (const item of flat.filter((i) => i.role)) expect(item.registerAccelerator).toBe(false);
    expect(flat.some((i) => ['hide', 'hideOthers', 'unhide', 'front', 'zoom'].includes(i.role ?? ''))).toBe(false);
    expect(flat.find((i) => i.role === 'copy')).toBeDefined();
  });

  it('macOS: unchanged', () => {
    const template = build(false).template;
    expect(withoutAcceleratorsOutsideMac(template, 'darwin')).toBe(template);
  });
});
