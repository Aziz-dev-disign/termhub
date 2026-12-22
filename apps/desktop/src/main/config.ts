import { TMUX_SESSION_PREFIX, TMUX_SOCKET_NAME } from '@termhub/shared';

const SOCKET_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Phase 10: tmux socket of development (unpackaged) builds. The installed
 * app uses TMUX_SOCKET_NAME (`termhub`); a development build never manages
 * the same tmux sessions as the installed app.
 */
export const DEV_TMUX_SOCKET_NAME = 'termhub-dev';

export class InvalidConfigError extends Error {
  override readonly name = 'InvalidConfigError';
}

export interface AppConfig {
  /** Effective tmux socket name (`tmux -L <socketName>`). */
  socketName: string;
  sessionPrefix: string;
  /** Windows: WSL distribution chosen explicitly (TERMHUB_WSL_DISTRO); null = automatic (Ubuntu). */
  wslDistro: string | null;
  /** Vite dev server URL, only set for unpackaged dev runs. */
  devServerUrl: URL | null;
}

/**
 * Default: `termhub` when packaged, `termhub-dev` otherwise.
 * `TERMHUB_TMUX_SOCKET` lets e2e tests (and packaged smoke tests) isolate
 * themselves from the real socket: it is honoured in BOTH builds (it can
 * only narrow what TermHub touches). An invalid value is a hard error:
 * silently falling back to the real socket could let tests touch the user's
 * sessions.
 */
function resolveSocketName(isPackaged: boolean, env: NodeJS.ProcessEnv): string {
  const override = env['TERMHUB_TMUX_SOCKET'];
  if (override === undefined || override === '') return isPackaged ? TMUX_SOCKET_NAME : DEV_TMUX_SOCKET_NAME;
  if (!SOCKET_NAME_PATTERN.test(override)) {
    throw new InvalidConfigError('TERMHUB_TMUX_SOCKET must match ^[A-Za-z0-9_-]{1,64}$');
  }
  return override;
}

const WSL_DISTRO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function resolveWslDistro(env: NodeJS.ProcessEnv): string | null {
  const raw = env['TERMHUB_WSL_DISTRO'];
  if (raw === undefined || raw === '') return null;
  if (!WSL_DISTRO_PATTERN.test(raw)) throw new InvalidConfigError('TERMHUB_WSL_DISTRO is not a valid distribution name');
  return raw;
}

/** Only a loopback http(s) URL is accepted as dev server. */
function resolveDevServerUrl(isPackaged: boolean, env: NodeJS.ProcessEnv): URL | null {
  const raw = env['ELECTRON_RENDERER_URL'];
  if (isPackaged || !raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InvalidConfigError('ELECTRON_RENDERER_URL is not a valid URL');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'];
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !loopback.includes(url.hostname)) {
    throw new InvalidConfigError('ELECTRON_RENDERER_URL must be a loopback http(s) URL');
  }
  return url;
}

export function loadAppConfig(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    socketName: resolveSocketName(isPackaged, env),
    sessionPrefix: TMUX_SESSION_PREFIX,
    wslDistro: resolveWslDistro(env),
    devServerUrl: resolveDevServerUrl(isPackaged, env),
  };
}
