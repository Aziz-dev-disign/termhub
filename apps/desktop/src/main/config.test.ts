import { describe, expect, it } from 'vitest';
import { TMUX_SESSION_PREFIX, TMUX_SOCKET_NAME } from '@termhub/shared';
import { DEV_TMUX_SOCKET_NAME, InvalidConfigError, loadAppConfig } from './config';

describe('loadAppConfig: TERMHUB_TMUX_SOCKET', () => {
  it('development builds default to their own termhub-dev socket (Phase 10)', () => {
    expect(DEV_TMUX_SOCKET_NAME).toBe('termhub-dev');
    expect(DEV_TMUX_SOCKET_NAME).not.toBe(TMUX_SOCKET_NAME);
    expect(loadAppConfig(false, {}).socketName).toBe(DEV_TMUX_SOCKET_NAME);
    expect(loadAppConfig(false, { TERMHUB_TMUX_SOCKET: '' }).socketName).toBe(DEV_TMUX_SOCKET_NAME);
  });

  it('is honoured in packaged and development builds (isolated smoke tests)', () => {
    expect(loadAppConfig(true, { TERMHUB_TMUX_SOCKET: 'termhub-smoke' }).socketName).toBe('termhub-smoke');
    expect(loadAppConfig(false, { TERMHUB_TMUX_SOCKET: 'termhub-e2e' }).socketName).toBe('termhub-e2e');
    expect(() => loadAppConfig(false, { TERMHUB_TMUX_SOCKET: '../x' })).toThrow(InvalidConfigError);
  });

  it('TERMHUB_WSL_DISTRO selects a distribution and is validated', () => {
    expect(loadAppConfig(true, { TERMHUB_WSL_DISTRO: 'Ubuntu-24.04' }).wslDistro).toBe('Ubuntu-24.04');
    expect(() => loadAppConfig(true, { TERMHUB_WSL_DISTRO: 'a b; rm' })).toThrow(InvalidConfigError);
  });

  it('the packaged app defaults to the dedicated termhub socket', () => {
    expect(loadAppConfig(true, {})).toEqual({
      socketName: TMUX_SOCKET_NAME,
      sessionPrefix: TMUX_SESSION_PREFIX,
      wslDistro: null,
      devServerUrl: null,
    });
    expect(loadAppConfig(true, { TERMHUB_TMUX_SOCKET: '' }).socketName).toBe(TMUX_SOCKET_NAME);
  });

  it.each(['termhub-e2e-123', 'a', 'A_b-9', 'x'.repeat(64)])('accepts %s', (socket) => {
    expect(loadAppConfig(true, { TERMHUB_TMUX_SOCKET: socket }).socketName).toBe(socket);
  });

  it.each(['../etc', 'a b', 'a;rm -rf /', '/tmp/sock', 'x'.repeat(65), 'é'])(
    'rejects %j instead of falling back to the real socket',
    (socket) => {
      expect(() => loadAppConfig(true, { TERMHUB_TMUX_SOCKET: socket })).toThrow(InvalidConfigError);
    },
  );
});

describe('loadAppConfig: ELECTRON_RENDERER_URL', () => {
  it('is ignored when packaged', () => {
    expect(loadAppConfig(true, { ELECTRON_RENDERER_URL: 'http://localhost:5173' }).devServerUrl).toBeNull();
  });

  it('accepts loopback http(s) URLs in dev', () => {
    expect(loadAppConfig(false, { ELECTRON_RENDERER_URL: 'http://localhost:5173' }).devServerUrl?.origin).toBe(
      'http://localhost:5173',
    );
    expect(loadAppConfig(false, { ELECTRON_RENDERER_URL: 'http://127.0.0.1:5173/' }).devServerUrl).not.toBeNull();
  });

  it.each(['https://example.com', 'file:///etc/passwd', 'not a url', 'http://localhost.evil.com'])(
    'rejects %s',
    (url) => {
      expect(() => loadAppConfig(false, { ELECTRON_RENDERER_URL: url })).toThrow(InvalidConfigError);
    },
  );
});
