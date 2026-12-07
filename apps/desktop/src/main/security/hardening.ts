import { app, session, type WebContents } from 'electron';
import { createLogger } from '../logger';

const log = createLogger('security');

/**
 * Scheme of a URL for logs ("https:", "file:", ...). Never the full URL: it
 * may carry user data (paths, query strings, credentials).
 */
export function urlScheme(rawUrl: string): string {
  try {
    return new URL(rawUrl).protocol;
  } catch {
    return 'invalid';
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

const hardened = new WeakSet<WebContents>();

/**
 * Blocks in-app navigation, redirects, new windows and <webview> for a
 * webContents. Idempotent (the global guard and window creation may both call it).
 *
 * Phase 9 (L6): a blocked navigation or `window.open` is only denied and
 * logged (scheme only). Nothing is ever forwarded to `shell.openExternal`: the
 * only external opening path is the explicit `agents:open-docs` IPC (fixed
 * https URLs chosen by Main).
 */
export function hardenWebContents(contents: WebContents): void {
  if (hardened.has(contents)) return;
  hardened.add(contents);
  contents.on('will-navigate', (event, url) => {
    event.preventDefault();
    log.warn('navigation blocked', { scheme: urlScheme(url) });
  });
  contents.on('will-redirect', (event, url) => {
    event.preventDefault();
    log.warn('redirect blocked', { scheme: urlScheme(url) });
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
    log.warn('webview blocked');
  });
  contents.setWindowOpenHandler(({ url }) => {
    log.warn('window.open denied', { scheme: urlScheme(url) });
    return { action: 'deny' };
  });
}

/**
 * Phase 9 (defense in depth): applies hardenWebContents to EVERY webContents
 * the app ever creates, not only the main window. Must be installed after `ready`, before
 * the first window.
 */
export function installGlobalWebContentsGuard(): void {
  app.on('web-contents-created', (_event, contents) => {
    try {
      hardenWebContents(contents);
    } catch {
      log.warn('could not harden a webContents', { type: contents.getType() });
    }
  });
}
