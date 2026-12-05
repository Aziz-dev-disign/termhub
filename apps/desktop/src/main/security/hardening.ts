import { session, shell, type WebContents } from 'electron';
import { createLogger } from '../logger';

const log = createLogger('security');

/** Opens http(s) URLs in the user's browser; everything else is dropped. */
function openExternalIfSafe(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return;
  }
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    void shell.openExternal(url.toString()).catch(() => {
      log.warn('openExternal failed');
    });
  }
}

/** Denies every permission request/check (camera, notifications, ...). */
export function denyAllPermissions(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    log.warn('permission request denied', { permission });
    callback(false);
  });
  ses.setPermissionCheckHandler(() => false);
}

/** Blocks in-app navigation, new windows and <webview> for a webContents. */
export function hardenWebContents(contents: WebContents): void {
  contents.on('will-navigate', (event, url) => {
    event.preventDefault();
    log.warn('navigation blocked');
    openExternalIfSafe(url);
  });
  contents.on('will-redirect', (event) => {
    event.preventDefault();
    log.warn('redirect blocked');
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
    log.warn('webview blocked');
  });
  contents.setWindowOpenHandler(({ url }) => {
    openExternalIfSafe(url);
    return { action: 'deny' };
  });
}
