import type { BaseWindow, MenuItemConstructorOptions } from 'electron';
import type { MenuCommand } from '@termhub/shared';
import type { MainMessages } from '../i18n/en';

/**
 * Pure builder of the native macOS application menu (no Electron runtime
 * import: unit-tested as data).
 *
 * Accelerator ownership: the menu only declares (explicitly or through a
 * role's default) system-level shortcuts. Every shortcut owned by the
 * renderer (Cmd+N, Cmd+Shift+N, Cmd+K, Cmd+Shift+K, Cmd+D, Cmd+Shift+D,
 * Cmd+1..9, Cmd+, Cmd+T, Cmd+F, Cmd+G, ...) must stay out of it: a menu
 * accelerator is handled before the page sees the key and would swallow it.
 *
 * Cmd+W is owned by the menu ("Close Pane", detach only) so macOS never
 * applies its default (closing the window); closing the window moves to
 * Cmd+Shift+W.
 *
 * Discoverability (lot 5 follow-up): every app action also has a menu item
 * (Settings…, New Session…, Split Right, …) that sends a `menu:command`; the
 * renderer runs it through the same code path as its shortcut. These items
 * declare NO accelerator: on macOS `registerAccelerator: false` is not
 * supported, so a declared key would be consumed by the menu (swallowed or
 * run twice). Their keys are shown in the context menu, tooltips, the
 * command palette and Settings > Shortcuts instead.
 *
 * Settings lot 6: every label comes from the Main catalog (`m`), including
 * role items (Electron's role defaults are English only). Ids, roles and
 * accelerators never depend on the language; the menu is rebuilt when it
 * changes.
 */

/** Stable id of the "Close Pane" item (QA: `Menu.getApplicationMenu().getMenuItemById(...)`). */
export const CLOSE_PANE_MENU_ITEM_ID = 'close-pane';
/** Stable id of the "Quit TermHub" item (QA: `Menu.getApplicationMenu().getMenuItemById(...)`). */
export const QUIT_MENU_ITEM_ID = 'quit';

/**
 * Menu items that only forward a renderer command (no accelerator), by stable
 * id (`menu-<command>`, QA: `Menu.getApplicationMenu().getMenuItemById(...)`).
 */
export const COMMAND_MENU_ITEM_PREFIX = 'menu-';
export const commandMenuItemId = (command: Exclude<MenuCommand, 'close-pane'>): string =>
  `${COMMAND_MENU_ITEM_PREFIX}${command}`;

export interface AppMenuOptions {
  /** Default process.platform; tests pin it (the template differs outside macOS). */
  platform?: NodeJS.Platform;
  appName: string;
  /** Menu labels in the current language (Main catalog). */
  m: MainMessages['menu'];
  /** Development (dev server): adds reload / toggleDevTools. */
  isDev: boolean;
  /** Forwards a command to the renderer of the target window. */
  sendCommand: (command: MenuCommand, window: BaseWindow | undefined) => void;
  /**
   * Settings lot 3: the explicit quit action (⌘Q / TermHub > Quit). Main
   * asks for confirmation when `confirmBeforeQuit` is on, then calls
   * `app.quit()` (through `before-quit`: clients detached, tmux sessions kept).
   */
  requestQuit: () => void;
}

const MAC_ONLY_ROLES = new Set(['hide', 'hideOthers', 'unhide', 'front', 'zoom']);

/**
 * Windows / Linux: a menu accelerator is handled BEFORE the page sees the key,
 * so Ctrl+C (copy role), Ctrl+W, Ctrl+Q… would never reach the shell in the
 * terminal. The menu keeps its commands but registers no accelerator: the
 * shortcuts are the Renderer's (Ctrl+Shift+<key>, see lib/pc-shortcuts).
 * macOS-only roles are dropped.
 */
export function withoutAcceleratorsOutsideMac(
  items: MenuItemConstructorOptions[],
  platform: NodeJS.Platform = process.platform,
): MenuItemConstructorOptions[] {
  if (platform === 'darwin') return items;
  const clean = (list: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
    list
      .filter((item) => !(item.role && MAC_ONLY_ROLES.has(item.role)))
      .map((item) => {
        const { accelerator: _accelerator, submenu, ...rest } = item;
        void _accelerator;
        const next: MenuItemConstructorOptions = { ...rest, ...(item.role ? { registerAccelerator: false } : {}) };
        if (Array.isArray(submenu)) next.submenu = clean(submenu);
        return next;
      })
      // A separator left at an edge or doubled by the filter above.
      .filter((item, i, all) => !(item.type === 'separator' && (i === 0 || i === all.length - 1 || all[i - 1]?.type === 'separator')));
  return clean(items);
}

export function buildAppMenuTemplate({
  appName,
  m,
  isDev,
  sendCommand,
  requestQuit,
  platform = process.platform,
}: AppMenuOptions): MenuItemConstructorOptions[] {
  return withoutAcceleratorsOutsideMac(buildTemplate({ appName, m, isDev, sendCommand, requestQuit }), platform);
}

function buildTemplate({
  appName,
  m,
  isDev,
  sendCommand,
  requestQuit,
}: AppMenuOptions): MenuItemConstructorOptions[] {
  /** A renderer command item: stable id, no accelerator (see the header comment). */
  const command = (cmd: Exclude<MenuCommand, 'close-pane'>, label: string): MenuItemConstructorOptions => ({
    id: commandMenuItemId(cmd),
    label,
    click: (_item, window) => sendCommand(cmd, window),
  });

  return [
    {
      label: appName,
      submenu: [
        // Explicit labels: role defaults use the bundle name ("Electron" in dev).
        { role: 'about', label: m.about(appName) },
        { type: 'separator' },
        command('settings', m.settings),
        { type: 'separator' },
        { role: 'hide', label: m.hide(appName) },
        { role: 'hideOthers', label: m.hideOthers },
        { role: 'unhide', label: m.showAll },
        { type: 'separator' },
        // Not the `quit` role: the confirmation (Settings > General) is only
        // for this explicit action. The Dock menu, a system shutdown or a
        // signal quit directly. Either way through `before-quit`: clients
        // detached, tmux sessions kept.
        { id: QUIT_MENU_ITEM_ID, label: m.quit(appName), accelerator: 'CmdOrCtrl+Q', click: () => requestQuit() },
      ],
    },
    {
      label: m.file,
      submenu: [
        command('new-session', m.newSession),
        command('new-project', m.newProject),
        command('new-tab', m.newTab),
        { type: 'separator' },
        {
          id: CLOSE_PANE_MENU_ITEM_ID,
          label: m.closePane,
          accelerator: 'CmdOrCtrl+W',
          click: (_item, window) => sendCommand('close-pane', window),
        },
        // Explicit accelerator: the `close` role defaults to Cmd+W.
        { label: m.closeWindow, role: 'close', accelerator: 'CmdOrCtrl+Shift+W' },
      ],
    },
    {
      label: m.edit,
      submenu: [
        { role: 'undo', label: m.undo },
        { role: 'redo', label: m.redo },
        { type: 'separator' },
        { role: 'cut', label: m.cut },
        { role: 'copy', label: m.copy },
        { role: 'paste', label: m.paste },
        { role: 'pasteAndMatchStyle', label: m.pasteAndMatchStyle },
        { role: 'delete', label: m.delete },
        { role: 'selectAll', label: m.selectAll },
        { type: 'separator' },
        command('find', m.find),
        command('clear-terminal', m.clearTerminal),
      ],
    },
    {
      label: m.view,
      submenu: [
        command('palette', m.commandPalette),
        command('open-changes', m.changes),
        command('open-skills', m.skills),
        { type: 'separator' },
        command('split-right', m.splitRight),
        command('split-down', m.splitDown),
        { type: 'separator' },
        command('next-tab', m.nextTab),
        command('previous-tab', m.previousTab),
        {
          label: m.moveFocus,
          submenu: [
            command('focus-pane-left', m.paneLeft),
            command('focus-pane-right', m.paneRight),
            command('focus-pane-up', m.paneAbove),
            command('focus-pane-down', m.paneBelow),
          ],
        },
        { type: 'separator' },
        ...(isDev
          ? ([
              { role: 'reload', label: m.reload },
              { role: 'toggleDevTools', label: m.toggleDevTools },
              { type: 'separator' },
            ] satisfies MenuItemConstructorOptions[])
          : []),
        { role: 'togglefullscreen', label: m.toggleFullScreen },
      ],
    },
    {
      label: m.window,
      submenu: [
        { role: 'minimize', label: m.minimize },
        { role: 'zoom', label: m.zoom },
        { type: 'separator' },
        { role: 'front', label: m.bringAllToFront },
      ],
    },
    {
      // `help` role: macOS adds its search field to this menu.
      role: 'help',
      label: m.help,
      submenu: [command('keyboard-shortcuts', m.keyboardShortcuts)],
    },
  ];
}
