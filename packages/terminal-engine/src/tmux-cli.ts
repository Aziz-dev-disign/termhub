import { execFile } from 'node:child_process';

/** Environment variables that must never leak into tmux processes we spawn. */
const STRIPPED_ENV_KEYS: ReadonlySet<string> = new Set(['TMUX', 'TMUX_PANE', 'NODE_OPTIONS', 'NODE_ENV', 'INIT_CWD']);

/**
 * Phase 9 (L4): prefixes of variables internal to TermHub itself (test hooks),
 * Electron, npm scripts, Vite and the VS Code integrated terminal. They
 * describe how TermHub was launched, not the user's environment, and would
 * otherwise be inherited by the tmux server and every shell it starts.
 * Everything else (PATH, HOME, USER, SHELL, LANG/LC_*, TMPDIR, SSH_AUTH_SOCK,
 * the user's own exports, ...) is kept: the shells are the user's own.
 */
const STRIPPED_ENV_PREFIXES: readonly string[] = ['TERMHUB_', 'ELECTRON_', 'npm_', 'VITE_', 'VSCODE_'];

/** True when an inherited variable is app / dev-tool internal and must not reach tmux. */
export function isStrippedTmuxEnvKey(key: string): boolean {
  if (STRIPPED_ENV_KEYS.has(key)) return true;
  const upper = key.toUpperCase();
  return STRIPPED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix.toUpperCase()));
}

/**
 * Environment for every tmux process (CLI calls and control clients). The
 * first call starts the tmux server, whose environment every future session
 * inherits.
 * - TMUX/TMUX_PANE are removed so that running inside a tmux session does not
 *   make `attach-session` refuse to nest or target the wrong server.
 * - App / dev-tool internal variables are removed (isStrippedTmuxEnvKey).
 * - TERM is forced to xterm-256color (matches xterm.js in the renderer).
 * - LANG falls back to a UTF-8 locale (Finder-launched apps often have none).
 */
export function buildTmuxEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !isStrippedTmuxEnvKey(key)) env[key] = value;
  }
  env.TERM = 'xterm-256color';
  if (!env.LANG) env.LANG = 'en_US.UTF-8';
  return env;
}

export class TmuxCommandError extends Error {
  override readonly name = 'TmuxCommandError';
  constructor(
    message: string,
    readonly args: readonly string[],
    /** Process exit code, or null when the process could not be run / was killed. */
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
  }
}

export interface TmuxResult {
  stdout: string;
  stderr: string;
}

export interface TmuxRunner {
  readonly tmuxPath: string;
  readonly socketName: string;
  /** TermHub config file passed as `-f` (undefined: tmux default lookup). */
  readonly configFile: string | undefined;
  /** Global tmux options placed before the command: `-L <socket> [-f <config>] -u`. */
  readonly baseArgs: readonly string[];
  run(args: readonly string[]): Promise<TmuxResult>;
}

const TMUX_COMMAND_TIMEOUT_MS = 10_000;

/**
 * Runs `tmux -L <socket> [-f <config>] -u <args...>` with an argv array (never a shell).
 */
export function createTmuxRunner(tmuxPath: string, socketName: string, configFile?: string): TmuxRunner {
  const baseArgs = ['-L', socketName, ...(configFile ? ['-f', configFile] : []), '-u'];
  return {
    tmuxPath,
    socketName,
    configFile,
    baseArgs,
    run(args) {
      const argv = [...baseArgs, ...args];
      return new Promise<TmuxResult>((resolve, reject) => {
        execFile(
          tmuxPath,
          argv,
          { env: buildTmuxEnv(), timeout: TMUX_COMMAND_TIMEOUT_MS, encoding: 'utf8', windowsHide: true },
          (error, stdout, stderr) => {
            if (error) {
              const exitCode = typeof error.code === 'number' ? error.code : null;
              // Never `error.message`: Node embeds the full argv ("Command failed:
              // <tmux> -L … -c <cwd> …"), which must not reach logs or the renderer.
              const detail =
                stderr.trim().split('\n', 1)[0] ||
                (error.killed ? 'timed out or killed' : exitCode !== null ? `exit code ${exitCode}` : 'could not be run');
              reject(new TmuxCommandError(`tmux ${args[0] ?? ''} failed: ${detail}`, argv, exitCode, stderr));
              return;
            }
            resolve({ stdout, stderr });
          },
        );
      });
    },
  };
}

/** True when tmux reports that the server is not running or has no session. */
export function isNoServerError(error: unknown): boolean {
  if (!(error instanceof TmuxCommandError) || error.exitCode === null) return false;
  return /no server running|error connecting to|no sessions/i.test(error.stderr);
}

/** True for a normal tmux failure (exit code != 0), as opposed to a spawn failure. */
export function isTmuxExitError(error: unknown): error is TmuxCommandError {
  return error instanceof TmuxCommandError && error.exitCode !== null;
}
