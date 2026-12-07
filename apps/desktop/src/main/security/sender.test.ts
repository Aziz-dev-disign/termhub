import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ net: { fetch: vi.fn() }, protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() } }));

const { SenderValidator } = await import('./sender');

/** Minimal fakes of WebContents / WebFrameMain / IpcMainEvent (Phase 9 security regression tests). */
class FakeContents extends EventEmitter {
  destroyed = false;
  constructor(readonly id: number) {
    super();
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
}

interface FakeFrame {
  url: string;
  parent: FakeFrame | null;
  isDestroyed(): boolean;
}

const frame = (url: string, parent: FakeFrame | null = null, destroyed = false): FakeFrame => ({
  url,
  parent,
  isDestroyed: () => destroyed,
});

function event(sender: FakeContents, senderFrame: FakeFrame | null) {
  return { sender, senderFrame } as unknown as Parameters<InstanceType<typeof SenderValidator>['isTrusted']>[0];
}

function trustedSetup(devServerUrl: URL | null = null) {
  const validator = new SenderValidator(devServerUrl);
  const contents = new FakeContents(1);
  validator.trust(contents as unknown as Parameters<InstanceType<typeof SenderValidator>['trust']>[0]);
  return { validator, contents };
}

describe('SenderValidator', () => {
  it('trusts the top-level app://termhub frame of a registered webContents', () => {
    const { validator, contents } = trustedSetup();
    expect(validator.isTrusted(event(contents, frame('app://termhub/index.html')))).toBe(true);
  });

  it('rejects a webContents it did not create (foreign sender)', () => {
    const { validator } = trustedSetup();
    expect(validator.isTrusted(event(new FakeContents(2), frame('app://termhub/index.html')))).toBe(false);
  });

  it('rejects a child frame (iframe), even with the app origin', () => {
    const { validator, contents } = trustedSetup();
    const top = frame('app://termhub/index.html');
    expect(validator.isTrusted(event(contents, frame('app://termhub/index.html', top)))).toBe(false);
  });

  it('rejects another origin, scheme or host, and unparsable URLs', () => {
    const { validator, contents } = trustedSetup();
    for (const url of ['https://termhub/index.html', 'app://evil/index.html', 'file:///index.html', 'about:blank', 'not a url', '']) {
      expect(validator.isTrusted(event(contents, frame(url)))).toBe(false);
    }
  });

  it('rejects a destroyed sender or frame, a missing frame, and forgets destroyed webContents', () => {
    const { validator, contents } = trustedSetup();
    expect(validator.isTrusted(event(contents, null))).toBe(false);
    expect(validator.isTrusted(event(contents, frame('app://termhub/', null, true)))).toBe(false);
    contents.destroyed = true;
    expect(validator.isTrusted(event(contents, frame('app://termhub/')))).toBe(false);
    contents.destroyed = false;
    contents.emit('destroyed');
    expect(validator.isTrusted(event(contents, frame('app://termhub/')))).toBe(false);
  });

  it('in development only accepts the dev server origin', () => {
    const { validator, contents } = trustedSetup(new URL('http://localhost:5173'));
    expect(validator.isTrusted(event(contents, frame('http://localhost:5173/index.html')))).toBe(true);
    expect(validator.isTrusted(event(contents, frame('http://localhost:5174/')))).toBe(false);
    expect(validator.isTrusted(event(contents, frame('app://termhub/index.html')))).toBe(false);
  });
});
