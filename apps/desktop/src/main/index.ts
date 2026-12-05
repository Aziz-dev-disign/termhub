import { join } from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import { createTerminalEngine } from '@termhub/terminal-engine';
import { InvalidConfigError, loadAppConfig, type AppConfig } from './config';
import { installQuitHandlers } from './lifecycle/shutdown';
import { registerIpcHandlers } from './ipc/register-ipc';
import { createLogger, describeError } from './logger';
import { registerAppProtocolHandler, registerAppSchemePrivileges } from './security/app-protocol';
import { buildDevCsp, installCspHeaders, PRODUCTION_CSP } from './security/csp';
import { denyAllPermissions } from './security/hardening';
import { SenderValidator } from './security/sender';
import { TerminalService } from './services/terminal-service';
import { createMainWindow } from './window';

const log = createLogger('main');

function loadConfigOrExit(): AppConfig | null {
  try {
    return loadAppConfig(app.isPackaged);
  } catch (err) {
    const message = err instanceof InvalidConfigError ? err.message : describeError(err);
    log.error('invalid configuration', { error: message });
    dialog.showErrorBox('TermHub configuration error', message);
    app.exit(1);
    return null;
  }
}

function main(): void {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  const config = loadConfigOrExit();
  if (!config) return;

  // Must happen before `ready`.
  registerAppSchemePrivileges();

  const senderValidator = new SenderValidator(config.devServerUrl);
  const terminal = new TerminalService({
    socketName: config.socketName,
    createEngine: () =>
      createTerminalEngine({ socketName: config.socketName, sessionPrefix: config.sessionPrefix }),
  });

  let mainWindow: BrowserWindow | null = null;
  const openWindow = (): void => {
    mainWindow = createMainWindow({ devServerUrl: config.devServerUrl, senderValidator, terminal });
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  };

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  installQuitHandlers(() => terminal.detachAll());

  void app.whenReady().then(() => {
    installCspHeaders(config.devServerUrl ? buildDevCsp(config.devServerUrl) : PRODUCTION_CSP);
    denyAllPermissions();
    if (!config.devServerUrl) registerAppProtocolHandler(join(__dirname, '../renderer'));
    registerIpcHandlers(senderValidator, terminal);

    log.info('starting', { socketName: config.socketName, dev: config.devServerUrl !== null });
    openWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) openWindow();
    });
  });
}

main();
