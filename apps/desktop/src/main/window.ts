import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import { createLogger } from './logger';
import { APP_INDEX_URL } from './security/app-protocol';
import { hardenWebContents } from './security/hardening';
import type { SenderValidator } from './security/sender';
import type { TerminalService } from './services/terminal-service';

const log = createLogger('window');

export interface CreateMainWindowDeps {
  devServerUrl: URL | null;
  senderValidator: SenderValidator;
  terminal: TerminalService;
}

export function createMainWindow({ devServerUrl, senderValidator, terminal }: CreateMainWindowDeps): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: '#171719',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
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
  contents.on('render-process-gone', (_event, details) => {
    log.warn('renderer process gone', { reason: details.reason });
    release('render-process-gone');
  });
  contents.once('destroyed', () => release('destroyed'));

  win.once('ready-to-show', () => win.show());

  const url = devServerUrl ? devServerUrl.toString() : APP_INDEX_URL;
  void win.loadURL(url).catch(() => log.error('failed to load renderer'));

  return win;
}
