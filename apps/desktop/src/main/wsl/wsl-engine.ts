import { TmuxNotFoundError, type EnginePathMapper, type TerminalEngineOptions } from '@termhub/terminal-engine';
import type { SetupGuide } from '@termhub/shared';
import { detectWslEnvironment, WSL_EXE, type WslEnvironment, type WslExec } from './wsl-environment';
import { PathMapper } from './path-mapper';

/** TmuxNotFoundError (code TMUX_NOT_FOUND) that carries the help the UI shows. */
export class WslSetupError extends TmuxNotFoundError {
  constructor(message: string, readonly setup: SetupGuide) {
    super(message);
  }
}

const MESSAGES: Record<SetupGuide['problem'], string> = {
  'wsl-missing': 'WSL is not installed. TermHub runs its terminals in WSL (Windows Subsystem for Linux).',
  'no-distro': 'WSL has no Linux distribution. Install Ubuntu to use terminal sessions.',
  'distro-not-found': 'The WSL distribution TermHub should use was not found.',
  'distro-unavailable': 'The WSL distribution could not be started.',
  'tmux-missing': 'tmux is not installed in the WSL distribution.',
};

export function toSetupError(env: Extract<WslEnvironment, { ok: false }>): WslSetupError {
  return new WslSetupError(MESSAGES[env.problem], {
    problem: env.problem,
    distro: env.distro,
    commands: [...env.commands],
  });
}

export interface WslEngineSetup {
  /** Options to merge into createTerminalEngine(). */
  engineOptions: Pick<TerminalEngineOptions, 'launcher' | 'trustPaths' | 'pathMapper' | 'tmuxPath'>;
  distro: string;
  wslVersion: 1 | 2 | null;
  mapper: PathMapper;
}

/**
 * Detects the WSL prerequisites and builds the launcher (the only place that
 * assembles a `wsl.exe` command line for tmux). Throws WslSetupError (a
 * TmuxNotFoundError) when something is missing: nothing is installed here.
 */
export async function prepareWslEngine(options: { configuredDistro: string | null; exec?: WslExec }): Promise<WslEngineSetup> {
  const env = await detectWslEnvironment({
    configuredDistro: options.configuredDistro,
    ...(options.exec ? { exec: options.exec } : {}),
  });
  if (!env.ok) throw toSetupError(env);
  const mapper = new PathMapper({ distro: env.distro });
  const pathMapper: EnginePathMapper = {
    toEngine: (p) => mapper.toWsl(p),
    fromEngine: (p) => mapper.toWindows(p),
  };
  return {
    distro: env.distro,
    wslVersion: env.wslVersion,
    mapper,
    engineOptions: {
      launcher: {
        file: WSL_EXE,
        prefixArgs: ['-d', env.distro, '--exec'],
        innerEnv: { TERM: 'xterm-256color', LANG: 'C.UTF-8' },
      },
      tmuxPath: 'tmux',
      trustPaths: true,
      pathMapper,
    },
  };
}
