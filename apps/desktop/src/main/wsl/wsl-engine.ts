import { TmuxNotFoundError, type EnginePathMapper, type TerminalEngineOptions } from '@termhub/terminal-engine';
import type { SetupGuide } from '@termhub/shared';
import { decodeWslText, defaultWslExec, detectWslEnvironment, WSL_EXE, type WslEnvironment, type WslExec } from './wsl-environment';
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

/** What TermHub itself may do (after confirmation). A custom distribution or one that cannot start is never touched. */
export function isInstallable(env: Extract<WslEnvironment, { ok: false }>): boolean {
  if (env.problem === 'distro-unavailable') return false;
  // apt-get is the only package manager the guided install knows.
  if (env.problem === 'tmux-missing') return /^(ubuntu|debian)/i.test(env.distro ?? '');
  if (env.problem === 'distro-not-found') return env.distro === null || /^ubuntu$/i.test(env.distro);
  return true;
}

export function toSetupError(env: Extract<WslEnvironment, { ok: false }>): WslSetupError {
  return new WslSetupError(MESSAGES[env.problem], {
    problem: env.problem,
    distro: env.distro,
    commands: [...env.commands],
    installable: isInstallable(env),
  });
}

export interface WslEngineSetup {
  /** Options to merge into createTerminalEngine(). */
  engineOptions: Pick<TerminalEngineOptions, 'launcher' | 'trustPaths' | 'pathMapper' | 'tmuxPath'>;
  distro: string;
  wslVersion: 1 | 2 | null;
  mapper: PathMapper;
  /** Home directory inside the distribution (Linux path; Main only, never sent to the Renderer). */
  home: string;
  /** `wsl.exe -d <distro> --exec`: how to run a program inside the distribution. */
  launcher: { file: string; prefixArgs: readonly string[] };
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
  const exec = options.exec ?? defaultWslExec;
  const homeResult = await exec(['-d', env.distro, '--exec', 'sh', '-c', 'printf %s "$HOME"']);
  const home = homeResult.code === 0 ? decodeWslText(homeResult.stdout).trim() : '';
  const pathMapper: EnginePathMapper = {
    toEngine: (p) => mapper.toWsl(p),
    fromEngine: (p) => mapper.toWindows(p),
  };
  return {
    distro: env.distro,
    wslVersion: env.wslVersion,
    mapper,
    home: home.startsWith('/') ? home : '/',
    launcher: { file: WSL_EXE, prefixArgs: ['-d', env.distro, '--exec'] },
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

/** Test hook (TERMHUB_WSL_SETUP_FAKE): the environment a given problem would report. */
export function fakeWslEnvironment(problem: SetupGuide['problem']): Extract<WslEnvironment, { ok: false }> {
  const distro = problem === 'tmux-missing' || problem === 'distro-unavailable' ? 'Ubuntu' : null;
  const commands =
    problem === 'tmux-missing'
      ? ['wsl -d Ubuntu -u root -- apt-get update', 'wsl -d Ubuntu -u root -- apt-get install -y tmux']
      : problem === 'distro-unavailable'
        ? ['wsl -d Ubuntu --exec echo ok']
        : ['wsl --install -d Ubuntu'];
  return { ok: false, problem, distro, detail: MESSAGES[problem], commands };
}
