import { chmod, stat } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { app, BrowserWindow, dialog, nativeTheme, net, shell } from 'electron';
import {
  createAgentRegistry,
  createClaudeCodeAdapter,
  createCodexAdapter,
  createSkillsEngine,
  defaultCodexFallbackDirs,
  defaultSkillRoots,
  detectShell,
  quoteCommandLine,
  resolveAgentEnvironment,
  type SkillsEngine,
} from '@termhub/agents';
import { openDatabase } from '@termhub/database';
import { createGitClient } from '@termhub/git';
import {
  EventChannel,
  type AppearanceState,
  type GeneralState,
  type LanguageState,
  type SessionsChangedEvent,
  type UiAppearanceState,
  type WorkspacePreferences,
  type UpdateStatus,
  type WslInstallStatus,
} from '@termhub/shared';
import {
  buildTmuxConfig,
  createTerminalEngine,
  resolveExplicitTmuxPath,
  TmuxNotFoundError,
  type TerminalEngine,
} from '@termhub/terminal-engine';
import { InvalidConfigError, loadAppConfig, type AppConfig } from '../config';
import { mainMessages } from '../i18n';
import { registerIpcHandlers } from '../ipc';
import { createLogger, describeError } from '../logger';
import { installAppMenu } from '../menu/app-menu';
import { registerAppProtocolHandler, registerAppSchemePrivileges } from '../security/app-protocol';
import { buildDevCsp, installCspHeaders, PRODUCTION_CSP } from '../security/csp';
import { denyAllPermissions, installGlobalWebContentsGuard } from '../security/hardening';
import { SenderValidator } from '../security/sender';
import { AgentService } from '../services/agent-service';
import { CommandsService } from '../services/commands-service';
import { ShellHistoryService } from '../services/shell-history-service';
import { InspectorService } from '../services/inspector-service';
import { AppearanceService } from '../services/appearance-service';
import type { AppContext } from '../services/app-context';
import { ClaudeUsageService } from '../services/claude-usage-service';
import { DatabaseRecovery } from '../services/database-recovery';
import { DATABASE_FILE_NAME, DatabaseService } from '../services/database-service';
import { DevDataImportService } from '../services/dev-data-import';
import { GeneralService } from '../services/general-service';
import { ChangesService } from '../services/changes-service';
import { GitService } from '../services/git-service';
import { LanguageService, systemLanguageOrFallback } from '../services/language-service';
import { resolveLoginItemSupport } from '../services/login-item';
import { ProjectService } from '../services/project-service';
import { SessionService } from '../services/session-service';
import { SkillsService } from '../services/skills-service';
import { SystemInfoService } from '../services/system-info-service';
import { TerminalArtService } from '../services/terminal-art-service';
import { TerminalService } from '../services/terminal-service';
import { TMUX_CONFIG_FILE_NAME, writeTmuxConfigFile } from '../services/tmux-config-file';
import { TmuxRecheck } from '../services/tmux-recheck';
import { createFakeSystemTheme, createNativeSystemTheme, isFakeSystemAppearance, type SystemTheme } from '../services/system-theme';
import { UiAppearanceService } from '../services/ui-appearance-service';
import { WorkspacePreferencesService } from '../services/workspace-preferences-service';
import { UnreadableRecordsService } from '../services/unreadable-records-service';
import { createUpdatePreferenceStore, UpdateCheckService } from '../services/update-check-service';
import { GITHUB_LATEST_RELEASE_URL } from '../services/update-release';
import { WorkspaceService } from '../services/workspace-service';
import {
  agentBaseEnv,
  createRevealRecorder,
  readTestHooks,
  SYSTEM_APPEARANCE_TEST_EVENT,
  type TestHooks,
} from '../test-hooks';
import { createMainWindow } from '../window';
import { fakeWslEnvironment, toSetupError } from '../wsl/wsl-engine';
import { ensureWslKeepAlive } from '../wsl/wsl-keepalive';
import { readStoredWslDistro, WslDistroSettingsService } from '../wsl/wsl-distro-settings';
import { WslRuntime } from '../wsl/wsl-runtime';
import { wslClaudeProjectsDir, wslSkillRoots } from '../wsl/wsl-roots';
import { createFileStateStore, defaultInstallRunner } from '../wsl/wsl-install-runner';
import { WslInstaller } from '../wsl/wsl-installer';
import { detectWslEnvironment } from '../wsl/wsl-environment';
import { applyDevDockIcon } from './dock-icon';
import { installProcessErrorHandlers } from './process-errors';
import { removeStaleImportFiles } from './stale-import-files';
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
 *   2. configuration (invalid => error dialog + exit, nothing started);
 *      tmux socket `termhub` when packaged, `termhub-dev` otherwise
 *   3. security before `ready`: privileged `app://` scheme
 *   4. quit handlers (shutdown coordinator, steps registered later)
 *   --- app ready ---
 *   5. security after `ready`: CSP headers, permission lockdown, global
 *      webContents guard, app:// handler, userData directory mode (0700)
 *   6. database: open + migrate (failure => degraded status, app continues)
 *   7. test hooks read once (all ignored when packaged, L5); services:
 *      terminal, system info, projects, workspace, agents (registry,
 *      detection lazy and cached: nothing is started), git (read-only, lazy),
 *      tmux re-check and dev-data import (Phase 10) -> AppContext
 *   8. IPC handlers, native application menu (renderer-owned shortcuts are
 *      never menu accelerators; ⌘Q asks for confirmation when the General
 *      preference says so, then goes through `before-quit`). Its labels
 *      follow the interface language (Settings lot 6): rebuilt, same ids /
 *      accelerators, each time the language is set
 *   9. terminal engine warm-up (async, non-fatal): write <userData>/tmux.conf,
 *      create the engine with it, ensure the tmux server runs
 *  10. main window (background from the stored application appearance,
 *      applied to nativeTheme just before)
 *  11. session reconciliation (async, after step 9, non-blocking, never
 *      fatal): records vs tmux. Never kills nor relaunches anything.
 *  12. update notice schedule (packaged app only, unless the loopback test
 *      hook is set; first check after 10 s, then every 24 h; nothing when
 *      disabled). Never downloads nor installs anything.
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

  // Phase 10: no fuse covers Chromium's remote debugging switches. A packaged
  // TermHub refuses to run with them (it would expose the renderer, and
  // through it the terminals, to any local client of that port).
  if (app.isPackaged && (app.commandLine.hasSwitch('remote-debugging-port') || app.commandLine.hasSwitch('remote-debugging-pipe'))) {
    createLogger('security').error('remote debugging is not allowed in the installed app');
    app.exit(1);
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
      // Before the database opens: work files of an import killed half-way.
      removeStaleImportFiles(app.getPath('userData'), DATABASE_FILE_NAME, createLogger('lifecycle'));
      context = createAppContext(config, coordinator);
      // Before the first window: native theme source and window background.
      context.uiAppearance.start();
      registerIpcHandlers(context);
      installAppMenu(context, createLogger('menu'));
      applyDevDockIcon(createLogger('lifecycle'));
      void reconcileAtStartup(context);
      context.updates.start();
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
      const m = mainMessages(context?.language.getLanguage() ?? startupLanguage()).startup;
      dialog.showErrorBox(m.failedTitle, m.failedDetail);
      app.exit(1);
    });
}

/**
 * Language of a message shown before the language preference can be read:
 * the system's (test hook honoured), else English. Never throws.
 */
function startupLanguage(): ReturnType<typeof systemLanguageOrFallback> {
  return systemLanguageOrFallback(() => systemLanguagesReader(readTestHooks(app.isPackaged))());
}

/**
 * Settings lot 6: the macOS preferred languages, read at each call (no change
 * event exists), or the TERMHUB_SYSTEM_LANGUAGES_FAKE test hook (unpackaged only).
 */
function systemLanguagesReader(hooks: TestHooks): () => readonly string[] {
  const fake = hooks.systemLanguagesFake;
  if (fake !== undefined) return () => fake;
  return () => app.getPreferredSystemLanguages();
}

function loadConfigOrExit(): AppConfig | null {
  try {
    return loadAppConfig(app.isPackaged);
  } catch (err) {
    const message = err instanceof InvalidConfigError ? err.message : describeError(err);
    log.error('invalid configuration', { error: message });
    // The database is not open yet: the system language (or English).
    dialog.showErrorBox(mainMessages(startupLanguage()).startup.configErrorTitle, message);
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

/**
 * Phase 10: the development build's database, offered once for import by the
 * installed app. Packaged: the dev build's userData (`@termhub/desktop`, the
 * package name). Unpackaged: only the TERMHUB_IMPORT_SOURCE test hook.
 */
function resolveImportSource(hooks: TestHooks): string | null {
  if (app.isPackaged) return join(app.getPath('appData'), '@termhub', 'desktop', DATABASE_FILE_NAME);
  return hooks.importSource ?? null;
}

/** Skills engine created on first use (its construction failing never prevents startup). */
function lazySkillsEngine(): SkillsEngine {
  let engine: SkillsEngine | null = null;
  const get = (): SkillsEngine => (engine ??= createSkillsEngine());
  return {
    scan: (options) => get().scan(options),
    read: (record, options) => get().read(record, options),
    resolveRevealPath: (record) => get().resolveRevealPath(record),
  };
}

function createAppContext(config: AppConfig, coordinator: ShutdownCoordinator): AppContext {
  // L5: test hooks read once, all ignored when packaged.
  const hooks = readTestHooks(app.isPackaged);
  // Copied next to the main bundle at build time (see electron.vite.config.ts).
  const migrationsFolder = join(__dirname, 'migrations');
  const database = new DatabaseService({
    filePath: join(app.getPath('userData'), DATABASE_FILE_NAME),
    migrationsFolder,
    openDatabase,
    logger: createLogger('database'),
  });
  database.open();

  // Windows: everything that must reach into the WSL distribution shares one lazy setup.
  // The choice made in Settings (the environment variable wins); read once, applied at this launch.
  const wslDistroFile = join(app.getPath('userData'), 'wsl-distro.json');
  const storedWslDistro = process.platform === 'win32' ? readStoredWslDistro(wslDistroFile) : null;
  const wslDistro = config.wslDistro ?? storedWslDistro;
  const wslRuntime = process.platform === 'win32' && !hooks.wslSetupFake ? new WslRuntime({ configuredDistro: wslDistro }) : null;

  const terminal = new TerminalService({
    createEngine: () => createConfiguredEngine(config, hooks, wslRuntime),
    ...(wslRuntime
      ? {
          baseSessionEnv: async (): Promise<Record<string, string>> => {
            const { env } = await agentRegistry.environment();
            return env.PATH && !/[\0\r\n]/.test(env.PATH) ? { PATH: env.PATH } : {};
          },
        }
      : {}),
  });

  // Post-MVP update notice. Supported in the packaged app; in a development
  // build only with the loopback TERMHUB_UPDATE_URL test hook (e2e).
  const updates = new UpdateCheckService({
    currentVersion: app.getVersion(),
    supported: app.isPackaged || hooks.updateUrl !== undefined,
    endpoint: hooks.updateUrl ?? GITHUB_LATEST_RELEASE_URL,
    // Chromium network stack (system proxy settings); no cookies, no cache.
    fetch: (url, init) => net.fetch(url, { ...init, credentials: 'omit', cache: 'no-store' }),
    preferences: createUpdatePreferenceStore(database),
    broadcast: broadcastUpdatesChanged,
    logger: createLogger('updates'),
    ...(hooks.updateInitialDelayMs !== undefined ? { initialDelayMs: hooks.updateInitialDelayMs } : {}),
  });

  // Registration order == shutdown order.
  coordinator.addStep({ name: 'stop-update-checks', run: () => updates.dispose(), timeoutMs: DATABASE_CLOSE_TIMEOUT_MS });
  // Kills the Git processes of the File Changes Explorer still running (read-only; never waits for them).
  let changes: ChangesService | null = null;
  coordinator.addStep({ name: 'cancel-changes-reads', run: () => changes?.dispose(), timeoutMs: DATABASE_CLOSE_TIMEOUT_MS });
  // Closes the Skills Explorer's filesystem watchers and aborts its scans / reads (read-only).
  let skills: SkillsService | null = null;
  coordinator.addStep({ name: 'stop-skills-watchers', run: () => skills?.dispose(), timeoutMs: DATABASE_CLOSE_TIMEOUT_MS });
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
  // Test hooks are passed explicitly (L5): no TERMHUB_* variable reaches the
  // detection environment of a packaged build.
  const agentRegistry = createAgentRegistry({
    adapters: [
      createClaudeCodeAdapter(),
      createCodexAdapter({ fallbackDirs: hooks.agentDisableFallback ? [] : defaultCodexFallbackDirs(homedir(), {}) }),
    ],
    // Windows: agents are detected and launched INSIDE the WSL distribution (never the Windows installs).
    resolveEnvironment: wslRuntime
      ? async () => resolveAgentEnvironment({ launcher: (await wslRuntime.get()).launcher })
      : () => resolveAgentEnvironment({ baseEnv: agentBaseEnv(app.isPackaged) }),
    ...(wslRuntime ? { detectShell: async () => detectShell({ launcher: (await wslRuntime.get()).launcher }) } : {}),
  });
  const agents = new AgentService({
    registry: agentRegistry,
    quoteCommandLine,
    // Looked up at call time (e2e tests stub it). Main passes fixed https URLs only.
    openExternal: (url) => shell.openExternal(url),
    logger: createLogger('agents'),
  });

  // Settings lot 5: preferences only (never touches tmux, a client or an agent's
  // installation). `sessions.create` asks it whether an agent is enabled.
  const workspacePreferences = new WorkspacePreferencesService({
    database,
    logger: createLogger('workspace-preferences'),
    broadcast: broadcastWorkspacePreferencesChanged,
  });

  // READ-ONLY. Git is located on the login-shell PATH resolved (and cached)
  // by the agent registry; TERMHUB_GIT_PATH is a test-only override. One
  // client (git located once) serves the status and the changes explorer.
  const gitClient = createGitClient({
    // Windows: git runs on the Windows side against the Windows project folders (Git for Windows).
    resolveEnvironment: wslRuntime ? () => Promise.resolve(hostGitEnvironment()) : () => agentRegistry.environment(),
    explicitPath: hooks.gitPath,
  });

  // Agent Intelligence phase 1: File Changes Explorer (READ-ONLY). "Reveal" only
  // shows the item in Finder (never openPath); TERMHUB_REVEAL_FAKE (tests,
  // unpackaged only) records the path instead. Looked up at call time.
  changes = new ChangesService({
    database,
    client: gitClient,
    logger: createLogger('changes'),
    showItemInFolder: hooks.revealFake ? createRevealRecorder() : (absolutePath) => shell.showItemInFolder(absolutePath),
  });

  // Agent Intelligence phase 2: Skills Explorer (READ-ONLY). Same reveal rule
  // (showItemInFolder only; TERMHUB_REVEAL_FAKE records). TERMHUB_SKILLS_ROOTS_FAKE
  // (tests, unpackaged only) replaces the real skill roots. The engine is built
  // on first use: a construction failure only fails the Skills listing.
  skills = new SkillsService({
    database,
    engine: lazySkillsEngine(),
    roots:
      hooks.skillsRootsFake ??
      (wslRuntime
        ? () => {
            const wsl = wslRuntime.peek();
            return wsl ? wslSkillRoots(wsl) : defaultSkillRoots(agentBaseEnv(app.isPackaged));
          }
        : defaultSkillRoots(agentBaseEnv(app.isPackaged))),
    git: gitClient,
    listAgents: () => agentRegistry.list(),
    logger: createLogger('skills'),
    showItemInFolder: hooks.revealFake ? createRevealRecorder() : (absolutePath) => shell.showItemInFolder(absolutePath),
  });

  // Agent Intelligence phase 3: Agent Command Center (READ-ONLY). Uses the
  // registry's cached detection only (no extra probe, never runs a command).
  const commands = new CommandsService({ registry: agentRegistry, logger: createLogger('commands') });

  const git = new GitService({
    database,
    client: gitClient,
    logger: createLogger('git'),
    // Follow `cd` in a live session (tmux pane_current_path; read-only query).
    liveWorkingDirectory: (name) =>
      terminal
        .getSessionInfo(name)
        .then((info) => info.paneCurrentPath || null)
        .catch(() => null),
  });

  const claudeUsage = new ClaudeUsageService({
    database,
    // Windows: Claude Code runs in WSL; its transcripts live in the distribution and are keyed by the Linux path.
    ...(wslRuntime
      ? {
          claudeProjectsDir: () => {
            const wsl = wslRuntime.peek();
            if (!wsl) throw new Error('WSL is not ready');
            return wslClaudeProjectsDir(wsl);
          },
          agentPath: (cwd: string) => {
            const wsl = wslRuntime.peek();
            if (!wsl) throw new Error('WSL is not ready');
            return wsl.mapper.toWsl(cwd);
          },
        }
      : {}),
  });

  const shellHistory = new ShellHistoryService({
    rootDir: app.getPath('userData'),
    sessionPrefix: config.sessionPrefix,
    logger: createLogger('shell-history'),
    ...(wslRuntime
      ? {
          wsl: {
            mapper: () => wslRuntime.peek()?.mapper ?? null,
            shell: async () => detectShell({ launcher: (await wslRuntime.get()).launcher }),
          },
        }
      : {}),
  });
  const sessions = new SessionService({
    database,
    terminal,
    shellHistory,
    agents,
    isAgentEnabled: (agentType) => workspacePreferences.isAgentEnabled(agentType),
    broadcast: broadcastSessionsChanged,
    logger: createLogger('sessions'),
  });

  const tmuxRecheck = new TmuxRecheck({ terminal, systemInfo, sessions, logger: createLogger('terminal') });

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
    // Phase 10: "Check again" on the tmux onboarding screen (no relaunch).
    tmuxRecheck,
    wslRuntime,
    wslDistroSettings: new WslDistroSettingsService({
      supported: wslRuntime !== null,
      stateFile: wslDistroFile,
      envDistro: config.wslDistro,
      startupChoice: storedWslDistro,
      active: () => wslRuntime?.peek()?.distro ?? null,
    }),
    // Windows: guided WSL + Ubuntu + tmux installation, only after an explicit confirmation.
    wslInstaller: new WslInstaller({
      runner: defaultInstallRunner,
      state: createFileStateStore(join(app.getPath('userData'), 'wsl-install-state.json')),
      detect: () =>
        hooks.wslSetupFake ? Promise.resolve(fakeWslEnvironment(hooks.wslSetupFake)) : detectWslEnvironment({ configuredDistro: wslDistro }),
      windowsUser: userInfo().username,
      logger: createLogger('wsl'),
      broadcast: broadcastWslInstallChanged,
      onInstalled: async () => {
        await tmuxRecheck.recheck();
        // The agents are looked up in the new distribution.
        await agentRegistry.list({ refresh: true });
      },
    }),
    // Phase 10: one-time import of the development build's data (empty database only).
    devImport: new DevDataImportService({
      sourcePath: resolveImportSource(hooks),
      database,
      migrationsFolder,
      sessions,
      logger: createLogger('import'),
    }),
    updates,
    git,
    changes,
    skills,
    commands,
    shellHistory,
    claudeUsage,
    inspector: new InspectorService({
      database,
      terminal,
      agents,
      git,
      claudeUsage,
      logger: createLogger('inspector'),
    }),
    terminalArt: new TerminalArtService({ database, artDir: join(app.getPath('userData'), TERMINAL_ART_DIR_NAME) }),
    // Settings lot 2: preferences only (never touches tmux, processes or terminal buffers).
    appearance: new AppearanceService({
      database,
      logger: createLogger('appearance'),
      broadcast: broadcastAppearanceChanged,
    }),
    // Settings lot 3: preferences only; the login item is read from macOS every
    // time. Development builds never register a login item (it would be the
    // Electron binary); TERMHUB_LOGIN_ITEM_FAKE (tests, unpackaged only) swaps
    // in an in-memory fake so tests never touch the real login items.
    general: new GeneralService({
      database,
      logger: createLogger('general'),
      broadcast: broadcastGeneralChanged,
      loginItem: resolveLoginItemSupport({
        isPackaged: app.isPackaged,
        platform: process.platform,
        fakeMode: hooks.loginItemFake,
        // Looked up when used, never in a development build.
        electron: () => ({
          getLoginItemSettings: (options) => app.getLoginItemSettings(options),
          setLoginItemSettings: (settings) => app.setLoginItemSettings(settings),
        }),
      }),
    }),
    // Settings lot 4: interface appearance only (never tmux, processes nor the
    // terminals' own theme). Sets the app's nativeTheme.themeSource, never the
    // macOS appearance; TERMHUB_SYSTEM_APPEARANCE_FAKE (tests, unpackaged only)
    // replaces the macOS light / dark value with an in-memory one.
    uiAppearance: new UiAppearanceService({
      database,
      logger: createLogger('ui-appearance'),
      systemTheme: createSystemTheme(hooks),
      setWindowBackground: setAllWindowsBackground,
      broadcast: broadcastUiAppearanceChanged,
    }),
    workspacePreferences,
    // Settings lot 6: TermHub's own texts only (never terminal output, names or
    // paths). 'system' follows the macOS preferred languages, read at call time;
    // TERMHUB_SYSTEM_LANGUAGES_FAKE (tests, unpackaged only) replaces them.
    language: new LanguageService({
      database,
      logger: createLogger('language'),
      systemLanguages: systemLanguagesReader(hooks),
      broadcast: broadcastLanguageChanged,
    }),
  };
}

/** Settings lot 6: `language:changed` (full state) to every window (all are created by us and trusted). */
function broadcastLanguageChanged(state: LanguageState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.LanguageChanged, state);
  }
}

/**
 * Electron's nativeTheme, or (test hook) a fake macOS appearance that e2e
 * tests flip with `process.emit(SYSTEM_APPEARANCE_TEST_EVENT, 'light' | 'dark')`.
 */
function createSystemTheme(hooks: TestHooks): SystemTheme {
  if (hooks.systemAppearanceFake === undefined) return createNativeSystemTheme(nativeTheme);
  const fake = createFakeSystemTheme(hooks.systemAppearanceFake, nativeTheme);
  (process as NodeJS.EventEmitter).on(SYSTEM_APPEARANCE_TEST_EVENT, (value: unknown) => {
    if (isFakeSystemAppearance(value)) fake.setSystemAppearance(value);
  });
  return fake;
}

/** Settings lot 4: native background of every window (seen before paint and while resizing). */
function setAllWindowsBackground(color: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.setBackgroundColor(color);
  }
}

/** Settings lot 4: `ui-appearance:changed` (full state) to every window (all are created by us and trusted). */
function broadcastUiAppearanceChanged(state: UiAppearanceState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.UiAppearanceChanged, state);
  }
}

/** Settings lot 5: `workspace-preferences:changed` to every window (all are created by us and trusted). */
function broadcastWorkspacePreferencesChanged(prefs: WorkspacePreferences): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.WorkspacePreferencesChanged, prefs);
  }
}

/** Phase 12: imported Terminal Art images live here, inside Electron's userData (never in SQLite as BLOBs). */
export const TERMINAL_ART_DIR_NAME = 'terminal-art';

/** `sessions:changed` to every window (all are created by us and trusted). */
function broadcastSessionsChanged(event: SessionsChangedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.SessionsChanged, event);
  }
}

/** Post-MVP: `updates:changed` to every window (all are created by us and trusted). */
function broadcastUpdatesChanged(status: UpdateStatus): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.UpdatesChanged, status);
  }
}

/** Windows host PATH (`;`-separated) for git.exe: unlike the agents, git reads the Windows project folders. */
function hostGitEnvironment(): { pathDirs: string[]; env: Record<string, string> } {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (typeof value === 'string') env[key] = value;
  const raw = env['Path'] ?? env['PATH'] ?? '';
  return { pathDirs: raw.split(';').map((d) => d.trim()).filter((d) => d.length > 0), env };
}

/** Windows: `system:wsl-install-changed` to every window. */
function broadcastWslInstallChanged(status: WslInstallStatus): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.WslInstallChanged, status);
  }
}

/** Settings lot 2: `appearance:changed` (full state) to every window (all are created by us and trusted). */
function broadcastAppearanceChanged(state: AppearanceState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.AppearanceChanged, state);
  }
}

/** Settings lot 3: `general:changed` (full state) to every window (all are created by us and trusted). */
function broadcastGeneralChanged(state: GeneralState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window.webContents;
    if (contents.isDestroyed()) continue;
    contents.send(EventChannel.GeneralChanged, state);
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
async function createConfiguredEngine(config: AppConfig, hooks: TestHooks, wslRuntime: WslRuntime | null): Promise<TerminalEngine> {
  const configFile = join(app.getPath('userData'), TMUX_CONFIG_FILE_NAME);
  // Windows: tmux runs in WSL, which reads its own terminfo (not the host's).
  const onWindows = wslRuntime !== null;
  const { changed } = await writeTmuxConfigFile(
    configFile,
    buildTmuxConfig(onWindows ? { defaultTerminal: 'screen-256color' } : {}),
  );
  engineLog.info(changed ? 'tmux config written' : 'tmux config up to date', { configFile: basename(configFile) });

  if (hooks.wslSetupFake) throw toSetupError(fakeWslEnvironment(hooks.wslSetupFake));
  let engine: TerminalEngine;
  if (onWindows) {
    // Throws WslSetupError (TMUX_NOT_FOUND + setup guide) when WSL/Ubuntu/tmux is missing.
    const wsl = await wslRuntime.get();
    engineLog.info('WSL engine', { distro: wsl.distro, wslVersion: wsl.wslVersion });
    // Keeps the distribution (and the tmux sessions in it) up after TermHub quits.
    await ensureWslKeepAlive({
      launcher: wsl.launcher,
      stateFile: join(app.getPath('userData'), 'wsl-keepalive.json'),
      logger: engineLog,
    });
    engine = createTerminalEngine({
      socketName: config.socketName,
      sessionPrefix: config.sessionPrefix,
      configFile: wsl.mapper.toWsl(configFile),
      ...wsl.engineOptions,
    });
  } else {
    // TERMHUB_TMUX_PATH (tests only, never set when packaged): not absolute / not
    // an executable file -> TmuxNotFoundError (TMUX_NOT_FOUND).
    const tmuxPath = hooks.tmuxPath === undefined ? undefined : await resolveExplicitTmuxPath(hooks.tmuxPath);
    engine = createTerminalEngine({
      socketName: config.socketName,
      sessionPrefix: config.sessionPrefix,
      configFile,
      ...(tmuxPath ? { tmuxPath } : {}),
    });
  }
  try {
    await engine.ensureServer();
    engineLog.info('tmux server ready', { socketName: config.socketName });
  } catch (err) {
    if (err instanceof TmuxNotFoundError || (err instanceof Error && err.name === 'TmuxNotFoundError')) throw err;
    engineLog.error('tmux server could not be started or configured', { error: describeError(err) });
  }
  return engine;
}
