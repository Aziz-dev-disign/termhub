import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import { APP_HOST, APP_SCHEME } from './app-protocol';

/**
 * Decides whether an IPC message comes from our own renderer:
 * 1. the sending webContents belongs to a window we created (registry);
 * 2. the sending frame is that webContents' top-level frame (no iframes);
 * 3. the frame's current URL has the renderer's origin: the Vite dev server
 *    origin in development, `app://termhub` in production.
 */
export class SenderValidator {
  private readonly trusted = new Set<number>();

  constructor(private readonly devServerUrl: URL | null) {}

  /** Registers a webContents we created. Auto-unregisters on destroy. */
  trust(contents: WebContents): void {
    const id = contents.id;
    this.trusted.add(id);
    contents.once('destroyed', () => this.trusted.delete(id));
  }

  /** True for a live webContents we created (used before Main pushes an event to it). */
  isTrustedContents(contents: WebContents): boolean {
    return !contents.isDestroyed() && this.trusted.has(contents.id);
  }

  isTrusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const contents = event.sender;
    if (contents.isDestroyed() || !this.trusted.has(contents.id)) return false;

    const frame = event.senderFrame;
    if (!frame || frame.isDestroyed() || frame.parent !== null) return false;

    return this.isAllowedUrl(frame.url);
  }

  private isAllowedUrl(rawUrl: string): boolean {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return false;
    }
    if (this.devServerUrl) {
      return url.origin === this.devServerUrl.origin;
    }
    // Node's URL gives "null" as origin for custom schemes: compare parts.
    return url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST;
  }
}
