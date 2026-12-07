import { chmod, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { app, BrowserWindow, dialog, shell } from 'electron';
import { createAgentRegistry, quoteCommandLine } from '@termhub/agents';
import { openDatabase } from '@termhub/database';
import { createGitClient, GIT_PATH_ENV } from '@termhub/git';
import { EventChannel, type SessionsChangedEvent } from '@termhub/shared';
import {
  buildTmuxConfig,
  createTerminalEngine,
  resolveExplicitTmuxPath,
  TmuxNotFoundError,
  type TerminalEngine,
} from '@termhub/terminal-engine';
import { InvalidConfigError, loadAppConfig, type AppConfig } from '../config';
import { registerIpcHandlers } from '../ipc';
import { createLogger, describeError } from '../logger';
import { installAppMenu } from '../menu/app-menu';
import { registerAppProtocolHandler, registerAppSchemePrivileges } from '../security/app-protocol';
import { buildDevCsp, installCspHeaders, PRODUCTION_CSP } from '../security/csp';
import { denyAllPermissions, installGlobalWebContentsGuard } from '../security/hardening';
import { SenderValidator } from '../security/sender';
import { AgentService } from '../services/agent-service';
import type { AppContext } from '../services/app-context';
import { DatabaseRecovery } from '../services/database-recovery';
import { DATABASE_FILE_NAME, DatabaseService } from '../services/database-service';
import { GitService } from '../services/git-service';
import { ProjectService } from '../services/project-service';
import { SessionService } from '../services/session-service';
import { SystemInfoService } from '../services/system-info-service';
import { TerminalService } from '../services/terminal-service';
import { TMUX_CONFIG_FILE_NAME, writeTmuxConfigFile } from '../services/tmux-config-file';
import { UnreadableRecordsService } from '../services/unreadable-records-service';
import { WorkspaceService } from '../services/workspace-service';
import { createMainWindow } from '../window';
import { applyDevDockIcon } from './dock-icon';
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
 *   5. security after `ready`: CSP headers, permission lockdown, global
 *      webContents guard, app:// handler, userData directory mode (0700)
 *   6. database: open + migrate (failure => degraded status, app continues)
 *   7. services: terminal, system info, projects, workspace, agents (registry,
 *      detection lazy and cached: nothing is started), git (read-only, lazy)
 *      -> AppContext
 *   8. IPC handlers, native application menu (set once; renderer-owned
 *      shortcuts are never menu accelerators)
 *   9. terminal engine warm-up (async, non-fatal): write <userData>/tmux.conf,
 *      create the engine with it, ensure the tmux server runs
 *  10. main window
 *  11. session reconciliation (async, after step 9, non-blocking, never
 *      fatal): records vs tmux. Never kills nor relaunches anything.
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
      installAppMenu(context, createLogger('menu'));
      applyDevDockIcon(createLogger('lifecycle'));
      void reconcileAtStartup(context);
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
  installGlobalWebContentsGuard();
  if (!config.devServerUrl) registerAppProtocolHandler(join(__dirname, '../renderer'));
  void restrictUserDataDirectory(app.getPath('userData'));
}

/**
 * Phase 9 (L9a): the userData directory (database, tmux.conf) is created by
 * Electron/Chromium with its own mode. Tighten it to 0700 when it is owned by
 * the current user and looser. Never fatal; only the mode change is logged.
 */
export async function restrictUserDataDirectory(dir: string): Promise<void> {
  try {
    const info = await stat(dir);
    if (!info.isDirectory()) return;
    if (typeof process.getuid === 'function' && info.uid !== process.getuid()) return;
    const mode = info.mode & 0o777;
    if ((mode & 0o077) === 0) return;
    await chmod(dir, 0o700);
    log.info('userData directory permissions tightened', { from: mode.toString(8), to: '700' });
  } catch (err) {
    log.warn('could not check the userData directory permissions', { error: describeError(err) });
  }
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

  // One registry for the app: detection is cached until an explicit refresh.
  // Never installs nor authenticates an agent.
  const agentRegistry = createAgentRegistry();
  const agents = new AgentService({
    registry: agentRegistry,
    quoteCommandLine,
    // Looked up at call time (e2e tests stub it). Main passes fixed https URLs only.
    openExternal: (url) => shell.openExternal(url),
    logger: createLogger('agents'),
  });

  const sessions = new SessionService({
    database,
    terminal,
    agents,
    broadcast: broadcastSessionsChanged,
    logger: createLogger('sessions'),
  });

  return {
    config,
    createLogger,
    senderValidator: new SenderValidator(config.devServerUrl),
    database,
    terminal,
    systemInfo,
    // Both return DATABASE_UNAVAILABLE while the store is not open.
    projects: new ProjectService({
      database,
      // Phase 8 (review fix): "Locate…" rebases session working directories.
      onSessionsChanged: (sessionIds) => sessions.notifyChanged(sessionIds),
    }),
    workspace: new WorkspaceService({ database, logger: createLogger('workspace') }),
    sessions,
    // Phase 8: explicit, confirmed recovery of an unreadable database (never touches tmux).
    recovery: new DatabaseRecovery({ database, sessions, logger: createLogger('database') }),
    records: new UnreadableRecordsService({ database, sessions, logger: createLogger('database') }),
    agents,
    git: new GitService({
      database,
      // READ-ONLY. Git is located on the login-shell PATH resolved (and cached)
      // by the agent registry; TERMHUB_GIT_PATH is a test-only override.
      client: createGitClient({
        resolveEnvironment: () => agentRegistry.environment(),
        explicitPath: readGitPathOverride(),
      }),
      logger: createLogger('git'),
      // Follow `cd` in a live session (tmux pane_current_path; read-only query).
      liveWorkingDirectory: (name) =>
        terminal
          .getSessionInfo(name)
          .then((info) => info.paneCurrentPath || null)
          .catch(() => null),
    }),
  };
}

/** Test-only hook: absolute path of the tmux executable. */
export const TMUX_PATH_ENV = 'TERMHUB_TMUX_PATH';

/**
 * TERMHUB_TMUX_PATH (tests only, ignored in packaged builds): absolute path of
 * the tmux executable, e.g. a non-existent path to exercise "tmux unavailable".
 * Not absolute / not an executable file -> TmuxNotFoundError (TMUX_NOT_FOUND).
 * Unset or empty -> undefined (normal lookup).
 */
async function readTmuxPathOverride(): Promise<string | undefined> {
  if (app.isPackaged) return undefined;
  const value = process.env[TMUX_PATH_ENV];
  if (value === undefined || value === '') return undefined;
  return resolveExplicitTmuxPath(value);
}

/** TERMHUB_GIT_PATH (tests only). Empty = not set; validated by locateGit (absolute executable file). */
function readGitPathOverride(): string | undefined {
  const value = process.env[GIT_PATH_ENV];
  return value === undefined || value === '' ? undefined : value;
}

/** `sessions:changed` to every window (all are created by us and trusted). */
function broadcastSessionsChanged(event: SessionsChangedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.SessionsChanged, event);
  }
}

/**
 * Warms up the engine, then reconciles session records against tmux. Runs
 * after the window is requested (never blocks it); failures are logged
 * without secrets and never fatal. Never kills nor relaunches anything:
 * sessions lost with their tmux server become `recovery_required`.
 */
async function reconcileAtStartup(ctx: AppContext): Promise<void> {
  await ctx.terminal.initialize();
  try {
    const { reconciled, changedSessionIds } = await ctx.sessions.reconcile();
    log.info('startup reconciliation done', { reconciled, changed: changedSessionIds.length });
  } catch (err) {
    log.error('startup reconciliation failed', { error: describeError(err) });
  }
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
  engineLog.info(changed ? 'tmux config written' : 'tmux config up to date', { configFile: basename(configFile) });

  const tmuxPath = await readTmuxPathOverride();
  const engine = createTerminalEngine({
    socketName: config.socketName,
    sessionPrefix: config.sessionPrefix,
    configFile,
    ...(tmuxPath ? { tmuxPath } : {}),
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
