import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const appEmitter = new EventEmitter();
const openExternal = vi.fn();
vi.mock('electron', () => ({
  app: { on: (name: string, listener: (...args: unknown[]) => void) => appEmitter.on(name, listener) },
  session: { defaultSession: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() } },
  shell: { openExternal },
}));

const { hardenWebContents, installGlobalWebContentsGuard, urlScheme } = await import('./hardening');

type OpenHandler = (details: { url: string }) => { action: string };

class FakeContents extends EventEmitter {
  openHandler: OpenHandler | null = null;
  setWindowOpenHandler(handler: OpenHandler): void {
    this.openHandler = handler;
  }
  getType(): string {
    return 'window';
  }
}

const preventable = () => ({ preventDefault: vi.fn() });

describe('webContents hardening (Phase 9, L6 + global guard)', () => {
  it('blocks navigation, redirects and webviews; window.open is denied; nothing is opened externally', () => {
    const contents = new FakeContents();
    hardenWebContents(contents as never);
    for (const name of ['will-navigate', 'will-redirect']) {
      for (const url of ['https://example.com/', 'http://user:pw@example.com/', 'file:///etc/passwd', 'javascript:alert(1)']) {
        const e = preventable();
        contents.emit(name, e, url);
        expect(e.preventDefault).toHaveBeenCalled();
      }
    }
    const w = preventable();
    contents.emit('will-attach-webview', w);
    expect(w.preventDefault).toHaveBeenCalled();
    expect(contents.openHandler?.({ url: 'https://example.com/' })).toEqual({ action: 'deny' });
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('is idempotent (one listener per event)', () => {
    const contents = new FakeContents();
    hardenWebContents(contents as never);
    hardenWebContents(contents as never);
    expect(contents.listenerCount('will-navigate')).toBe(1);
  });

  it('the global guard hardens every webContents created later', () => {
    installGlobalWebContentsGuard();
    const contents = new FakeContents();
    appEmitter.emit('web-contents-created', {}, contents);
    const e = preventable();
    contents.emit('will-navigate', e, 'https://example.com/');
    expect(e.preventDefault).toHaveBeenCalled();
    expect(contents.openHandler?.({ url: 'https://x.example/' })).toEqual({ action: 'deny' });
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('logs only the URL scheme', () => {
    expect(urlScheme('https://user:secret@example.com/path?q=1')).toBe('https:');
    expect(urlScheme('nope')).toBe('invalid');
  });
});
