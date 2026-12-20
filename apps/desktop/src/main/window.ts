import { join } from 'node:path';
import { app, BrowserWindow, dialog, type MessageBoxOptions } from 'electron';
import { CrashWindowPolicy, RendererRecovery, type RecoveryChoice } from './lifecycle/renderer-recovery';
import type { MainMessages } from './i18n';
import { createLogger } from './logger';
import { APP_INDEX_URL } from './security/app-protocol';
import { hardenWebContents } from './security/hardening';
import type { AppContext } from './services/app-context';

const log = createLogger('window');

// Set once the app starts quitting (the quit sequence always completes):
// a renderer that dies during shutdown is never reloaded.
let appQuitting = false;
let quitWatchInstalled = false;
function watchQuit(): void {
  if (quitWatchInstalled) return;
  quitWatchInstalled = true;
  app.on('before-quit', () => {
    appQuitting = true;
  });
}

/**
 * Native choice after repeated renderer crashes. `dialog` is looked up at call
 * time (e2e tests stub `dialog.showMessageBox` from the main context). Texts in
 * the interface language at the time it opens (Settings lot 6).
 */
async function promptRecovery(win: BrowserWindow, m: MainMessages['rendererRecovery']): Promise<RecoveryChoice> {
  const options: MessageBoxOptions = {
    type: 'warning',
    buttons: [m.reload, m.quit],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    message: m.message,
    detail: m.detail,
  };
  const result = win.isDestroyed()
    ? await dialog.showMessageBox(options)
    : await dialog.showMessageBox(win, options);
  return result.response === 1 ? 'quit' : 'reload';
}

export function createMainWindow(
  ctx: Pick<AppContext, 'config' | 'senderValidator' | 'terminal' | 'uiAppearance' | 'language'>,
): BrowserWindow {
  const { senderValidator, terminal } = ctx;
  const { devServerUrl } = ctx.config;
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    // Settings lot 4: the stored application theme (dark when unavailable), no flash before paint.
    backgroundColor: ctx.uiAppearance.windowBackground(),
    // macOS: content under the traffic lights. Other platforms keep the native frame.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : { autoHideMenuBar: true }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      // Phase 10 (L7): no DevTools at all in the packaged app.
      devTools: !app.isPackaged,
    },
  });

  const contents = win.webContents;
  const ownerId = contents.id;
  senderValidator.trust(contents);
  hardenWebContents(contents);

  // Clients belong to the renderer instance that attached them: when the page
  // goes away (reload, crash, destroy) its PTY clients are detached. tmux
  // sessions are never killed.
  const release = (reason: string): void => {
    void terminal.releaseOwner(ownerId).catch(() => {
      log.warn('failed to release renderer clients', { reason });
    });
  };
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) release('navigation');
  });

  // Phase 9: bounded automatic reload after a renderer crash (see renderer-recovery.ts).
  watchQuit();
  const recovery = new RendererRecovery({
    policy: new CrashWindowPolicy(),
    isWindowAlive: () => !win.isDestroyed() && !contents.isDestroyed(),
    isQuitting: () => appQuitting,
    releaseClients: () => terminal.releaseOwner(ownerId),
    reload: () => contents.reload(),
    quit: () => app.quit(),
    promptUser: () => promptRecovery(win, ctx.language.messages().rendererRecovery),
    logger: log,
  });
  contents.on('render-process-gone', (_event, details) => {
    void recovery.handleGone(details.reason);
  });
  contents.once('destroyed', () => release('destroyed'));

  win.once('ready-to-show', () => win.show());

  const url = devServerUrl ? devServerUrl.toString() : APP_INDEX_URL;
  void win.loadURL(url).catch(() => log.error('failed to load renderer'));

  return win;
}
