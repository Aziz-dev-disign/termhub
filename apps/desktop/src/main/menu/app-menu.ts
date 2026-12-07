import { app, BrowserWindow, Menu, type BaseWindow } from 'electron';
import { APP_DISPLAY_NAME } from '@termhub/shared/constants';
import { EventChannel, type MenuCommand, type MenuCommandEvent } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { buildAppMenuTemplate } from './app-menu-template';

/**
 * Builds and sets the native application menu. Call once, after `ready`.
 * Menu commands are pushed to the renderer as `menu:command` events; Main
 * never acts on them itself (closing a pane is a renderer detach).
 */
export function installAppMenu(ctx: Pick<AppContext, 'config' | 'senderValidator'>, logger: Logger): void {
  // Display name only: `app.name` stays the package name, because it decides
  // the userData directory (the database location must not move).
  app.setAboutPanelOptions({ applicationName: APP_DISPLAY_NAME, applicationVersion: app.getVersion() });
  const template = buildAppMenuTemplate({
    appName: APP_DISPLAY_NAME,
    isDev: ctx.config.devServerUrl !== null,
    sendCommand: (command, window) => sendMenuCommand(ctx, logger, command, window),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * Target: the window the menu was used from, else the focused window, else
 * the only window (a programmatic `MenuItem.click()` passes no window).
 * Only a live webContents created by TermHub receives the event.
 */
function sendMenuCommand(
  ctx: Pick<AppContext, 'senderValidator'>,
  logger: Logger,
  command: MenuCommand,
  window: BaseWindow | undefined,
): void {
  const all = BrowserWindow.getAllWindows();
  const target =
    (window ? BrowserWindow.fromId(window.id) : null) ??
    BrowserWindow.getFocusedWindow() ??
    (all.length === 1 ? all[0] : null);
  if (!target || target.isDestroyed() || !ctx.senderValidator.isTrustedContents(target.webContents)) {
    logger.warn('menu command without target window', { command });
    return;
  }
  const event: MenuCommandEvent = { command };
  target.webContents.send(EventChannel.MenuCommand, event);
}
