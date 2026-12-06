import { join } from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import { openDatabase } from '@termhub/database';
import {
  buildTmuxConfig,
  createTerminalEngine,
  TmuxNotFoundError,
  type TerminalEngine,
} from '@termhub/terminal-engine';
import { InvalidConfigError, loadAppConfig, type AppConfig } from '../config';
import { registerIpcHandlers } from '../ipc';
import { createLogger, describeError } from '../logger';
import { registerAppProtocolHandler, registerAppSchemePrivileges } from '../security/app-protocol';
import { buildDevCsp, installCspHeaders, PRODUCTION_CSP } from '../security/csp';
import { denyAllPermissions } from '../security/hardening';
import { SenderValidator } from '../security/sender';
import type { AppContext } from '../services/app-context';
import { DATABASE_FILE_NAME, DatabaseService } from '../services/database-service';
import { ProjectService } from '../services/project-service';
import { SystemInfoService } from '../services/system-info-service';
import { TerminalService } from '../services/terminal-service';
import { TMUX_CONFIG_FILE_NAME, writeTmuxConfigFile } from '../services/tmux-config-file';
import { WorkspaceService } from '../services/workspace-service';
import { createMainWindow } from '../window';
import { installProcessErrorHandlers } from './process-errors';
import { DETACH_TIMEOUT_MS, installQuitHandlers } from './shutdown';
import { ShutdownCoordinator } from './shutdown-coordinator';

const log = createLogger('startup');

/** Closing SQLite is synchronous and fast; the bound is a safety net. */
const DATABASE_CLOSE_TIMEOUT_MS = 1000;

/**
 * Startup sequence (explicit and ordered):
 *
 *   0. process-level error handlers
 *   1. single-instance lock
 *   2. configuration (invalid => error dialog + exit, nothing started)
 *   3. security before `ready`: privileged `app://` scheme
 *   4. quit handlers (shutdown coordinator, steps registered later)
 *   --- app ready ---
 *   5. security after `ready`: CSP headers, permission lockdown, app:// handler
 *   6. database: open + migrate (failure => degraded status, app continues)
 *   7. services: terminal, system info, projects, workspace -> AppContext
 *   8. IPC handlers
 *   9. terminal engine warm-up (async, non-fatal): write <userData>/tmux.conf,
 *      create the engine with it, ensure the tmux server runs
 *  10. main window
 *
 * Shutdown (see ShutdownCoordinator): detach PTY clients (timeout) -> close
 * the database -> quit. tmux sessions are never killed.
 */
export function startApp(): void {
  installProcessErrorHandlers(createLogger('process'));

  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  const config = loadConfigOrExit();
  if (!config) return;

  registerAppSchemePrivileges();

  const coordinator = new ShutdownCoordinator(createLogger('lifecycle'));
  let context: AppContext | null = null;
  installQuitHandlers({
    coordinator,
    detachClients: () => context?.terminal.detachAll() ?? Promise.resolve(),
    logger: createLogger('lifecycle'),
  });

  void app
    .whenReady()
    .then(() => {
      if (coordinator.started) return; // Quit requested before ready.
      installRuntimeSecurity(config);
      context = createAppContext(config, coordinator);
      registerIpcHandlers(context);
      void context.terminal.initialize();
      log.info('starting', {
        version: app.getVersion(),
        socketName: config.socketName,
        dev: config.devServerUrl !== null,
        database: context.database.status().status,
      });
      openMainWindowOnDemand(context);
    })
    .catch((err: unknown) => {
      // Unrecoverable startup failure (not the database: it degrades).
      log.error('startup failed', { error: describeError(err) });
      dialog.showErrorBox('TermHub failed to start', 'An unexpected error occurred during startup.');
      app.exit(1);
    });
}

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

function installRuntimeSecurity(config: AppConfig): void {
  installCspHeaders(config.devServerUrl ? buildDevCsp(config.devServerUrl) : PRODUCTION_CSP);
  denyAllPermissions();
  if (!config.devServerUrl) registerAppProtocolHandler(join(__dirname, '../renderer'));
}

function createAppContext(config: AppConfig, coordinator: ShutdownCoordinator): AppContext {
  const database = new DatabaseService({
    filePath: join(app.getPath('userData'), DATABASE_FILE_NAME),
    // Copied next to the main bundle at build time (see electron.vite.config.ts).
    migrationsFolder: join(__dirname, 'migrations'),
    openDatabase,
    logger: createLogger('database'),
  });
  database.open();

  const terminal = new TerminalService({
    createEngine: () => createConfiguredEngine(config),
  });

  // Registration order == shutdown order.
  coordinator.addStep({ name: 'detach-terminal-clients', run: () => terminal.detachAll(), timeoutMs: DETACH_TIMEOUT_MS });
  coordinator.addStep({ name: 'close-database', run: () => database.close(), timeoutMs: DATABASE_CLOSE_TIMEOUT_MS });

  const systemInfo = new SystemInfoService({
    appVersion: app.getVersion(),
    socketName: config.socketName,
    getTmuxStatus: () => terminal.getTmuxStatus(),
    getDatabaseStatus: () => database.status(),
  });

  return {
    config,
    createLogger,
    senderValidator: new SenderValidator(config.devServerUrl),
    database,
    terminal,
    systemInfo,
    // Both return DATABASE_UNAVAILABLE while the store is not open.
    projects: new ProjectService({ database }),
    workspace: new WorkspaceService({ database }),
  };
}

function openMainWindowOnDemand(ctx: AppContext): void {
  let mainWindow: BrowserWindow | null = null;
  const openWindow = (): void => {
    mainWindow = createMainWindow(ctx);
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  };

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });

  openWindow();
}

const engineLog = createLogger('terminal-engine');

/**
 * Builds the engine with the TermHub-owned tmux config (the user's
 * ~/.tmux.conf is never loaded on the TermHub socket), then starts / reconfigures
 * the tmux server. Called lazily by TerminalService, retried until it succeeds:
 *
 * - config write failure -> throws (never fall back to the user's config);
 * - tmux missing -> throws TmuxNotFoundError (TMUX_NOT_FOUND, retried later);
 * - any other ensureServer failure -> logged, the engine is still used
 *   (every tmux invocation passes `-f <config>` anyway).
 */
async function createConfiguredEngine(config: AppConfig): Promise<TerminalEngine> {
  const configFile = join(app.getPath('userData'), TMUX_CONFIG_FILE_NAME);
  const { changed } = await writeTmuxConfigFile(configFile, buildTmuxConfig());
  engineLog.info(changed ? 'tmux config written' : 'tmux config up to date', { configFile });

  const engine = createTerminalEngine({
    socketName: config.socketName,
    sessionPrefix: config.sessionPrefix,
    configFile,
  });
  try {
    await engine.ensureServer();
    engineLog.info('tmux server ready', { socketName: config.socketName });
  } catch (err) {
    if (err instanceof TmuxNotFoundError || (err instanceof Error && err.name === 'TmuxNotFoundError')) throw err;
    engineLog.error('tmux server could not be started or configured', { error: describeError(err) });
  }
  return engine;
}
