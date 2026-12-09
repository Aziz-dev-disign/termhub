import type { BaseWindow, MenuItemConstructorOptions } from 'electron';
import type { MenuCommand } from '@termhub/shared';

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
  appName: string;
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

export function buildAppMenuTemplate({
  appName,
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
        { role: 'about', label: `About ${appName}` },
        { type: 'separator' },
        command('settings', 'Settings…'),
        { type: 'separator' },
        { role: 'hide', label: `Hide ${appName}` },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        // Not the `quit` role: the confirmation (Settings > General) is only
        // for this explicit action. The Dock menu, a system shutdown or a
        // signal quit directly. Either way through `before-quit`: clients
        // detached, tmux sessions kept.
        { id: QUIT_MENU_ITEM_ID, label: `Quit ${appName}`, accelerator: 'CmdOrCtrl+Q', click: () => requestQuit() },
      ],
    },
    {
      label: 'File',
      submenu: [
        command('new-session', 'New Session…'),
        command('new-project', 'New Project…'),
        command('new-tab', 'New Tab'),
        { type: 'separator' },
        {
          id: CLOSE_PANE_MENU_ITEM_ID,
          label: 'Close Pane',
          accelerator: 'CmdOrCtrl+W',
          click: (_item, window) => sendCommand('close-pane', window),
        },
        // Explicit accelerator: the `close` role defaults to Cmd+W.
        { label: 'Close Window', role: 'close', accelerator: 'CmdOrCtrl+Shift+W' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
        { type: 'separator' },
        command('find', 'Find…'),
        command('clear-terminal', 'Clear Terminal'),
      ],
    },
    {
      label: 'View',
      submenu: [
        command('palette', 'Command Palette…'),
        { type: 'separator' },
        command('split-right', 'Split Right'),
        command('split-down', 'Split Down'),
        { type: 'separator' },
        command('next-tab', 'Next Tab'),
        command('previous-tab', 'Previous Tab'),
        {
          label: 'Move Focus',
          submenu: [
            command('focus-pane-left', 'Pane on the Left'),
            command('focus-pane-right', 'Pane on the Right'),
            command('focus-pane-up', 'Pane Above'),
            command('focus-pane-down', 'Pane Below'),
          ],
        },
        { type: 'separator' },
        ...(isDev
          ? ([{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] satisfies MenuItemConstructorOptions[])
          : []),
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }],
    },
    {
      // `help` role: macOS adds its search field to this menu.
      role: 'help',
      label: 'Help',
      submenu: [command('keyboard-shortcuts', 'Keyboard Shortcuts')],
    },
  ];
}
