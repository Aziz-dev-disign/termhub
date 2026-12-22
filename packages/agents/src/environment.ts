import { constants as fsConstants } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PROBE_TIMEOUT_MS, runProbe } from './process';
import type { AgentEnvironment, ExecLauncher, ShellInfo } from './types';

export const DEFAULT_SHELL = '/bin/zsh';
export const SHELLS_FILE = '/etc/shells';

/**
 * TEST-ONLY hook: colon-separated absolute directories PREPENDED to the
 * resolved PATH (used by tests to inject a fake `codex`). Entries that are not
 * absolute existing directories are ignored.
 */
export const EXTRA_PATH_ENV = 'TERMHUB_AGENT_EXTRA_PATH';

export const PATH_BEGIN_MARKER = '__TERMHUB_PATH_BEGIN__';
export const PATH_END_MARKER = '__TERMHUB_PATH_END__';
/** FIXED command string run by the login shell: nothing is ever interpolated into it. */
export const LOGIN_SHELL_PATH_COMMAND = `printf '${PATH_BEGIN_MARKER}%s${PATH_END_MARKER}' "$PATH"`;

/** Fallback directories appended to process PATH when the login shell cannot be queried. */
export function standardPathDirs(homeDir: string = os.homedir()): string[] {
  return ['/opt/homebrew/bin', '/usr/local/bin', path.join(homeDir, '.local', 'bin'), '/usr/bin', '/bin'];
}

type EnvLike = Readonly<Record<string, string | undefined>>;

function stringEnv(env: EnvLike): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    await access(file, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Splits a PATH-like string; keeps absolute entries only (normalized, no control chars). */
function splitPath(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(':')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && path.isAbsolute(entry) && !/[\u0000-\u001f\u007f]/.test(entry))
    .map((entry) => path.normalize(entry));
}

/** Keeps existing directories, first occurrence wins. */
async function existingUniqueDirs(entries: readonly string[]): Promise<string[]> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of entries) {
    if (seen.has(entry)) continue;
    seen.add(entry);
    if (await isDirectory(entry)) out.push(entry);
  }
  return out;
}

/** Extracts the PATH printed between the markers (noise from rc files is ignored). */
export function parseLoginShellPath(stdout: string): string | null {
  const begin = stdout.lastIndexOf(PATH_BEGIN_MARKER);
  if (begin < 0) return null;
  const start = begin + PATH_BEGIN_MARKER.length;
  const end = stdout.indexOf(PATH_END_MARKER, start);
  if (end < 0) return null;
  const value = stdout.slice(start, end);
  return value.length > 0 ? value : null;
}

export interface DetectShellOptions {
  /** Ask the distribution behind this launcher (WSL) instead of this machine. */
  launcher?: ExecLauncher;
  env?: EnvLike;
  /** Defaults to /etc/shells. */
  shellsFile?: string;
}

/**
 * The user's login shell: `$SHELL` if it is an absolute path listed in
 * /etc/shells and an executable file; otherwise /bin/zsh (macOS default).
 */
/** FIXED script: the account's login shell if /etc/shells lists it (nothing interpolated). */
const REMOTE_SHELL_SCRIPT =
  's=$(getent passwd "$(id -un)" | cut -d: -f7); if [ -n "$s" ] && grep -qx "$s" /etc/shells; then printf %s "$s"; fi';

async function detectRemoteShell(launcher: ExecLauncher): Promise<ShellInfo> {
  const result = await runProbe('sh', ['-c', REMOTE_SHELL_SCRIPT], { launcher, env: {}, timeoutMs: PROBE_TIMEOUT_MS });
  const found = result.ok ? result.stdout.trim() : '';
  const shellPath = found.startsWith('/') && !/[\u0000-\u001f\u007f\s]/.test(found) ? found : '/bin/bash';
  const base = path.posix.basename(shellPath);
  return { path: shellPath, kind: base === 'zsh' ? 'zsh' : base === 'bash' ? 'bash' : 'other' };
}

export async function detectShell(options: DetectShellOptions = {}): Promise<ShellInfo> {
  if (options.launcher) return detectRemoteShell(options.launcher);
  const env = options.env ?? process.env;
  const candidate = env.SHELL;
  let shellPath = DEFAULT_SHELL;
  if (typeof candidate === 'string' && path.isAbsolute(candidate)) {
    let allowed: string[] = [];
    try {
      allowed = (await readFile(options.shellsFile ?? SHELLS_FILE, 'utf8'))
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#'));
    } catch {
      allowed = [];
    }
    if (allowed.includes(candidate) && (await isExecutableFile(candidate))) shellPath = candidate;
  }
  const base = path.basename(shellPath);
  return { path: shellPath, kind: base === 'zsh' ? 'zsh' : base === 'bash' ? 'bash' : 'other' };
}

export interface ResolveAgentEnvironmentOptions {
  /** Resolve the login-shell PATH of the distribution behind this launcher (WSL). */
  launcher?: ExecLauncher;
  /** Defaults to process.env. */
  baseEnv?: EnvLike;
  /** Defaults to detectShell({ env: baseEnv }). */
  shell?: ShellInfo;
  /** Login-shell query timeout (default 5 s). */
  timeoutMs?: number;
  /** Used for the ~/.local/bin fallback (default os.homedir()). */
  homeDir?: string;
}

/**
 * Resolves the PATH the user gets in a terminal. Electron launched from Finder
 * inherits a minimal PATH, so the login shell is asked once:
 * `$SHELL -ilc "<fixed printf>"` (stdin ignored, timeout), parsed between
 * markers. On failure: process PATH + standard directories. The test-only
 * `TERMHUB_AGENT_EXTRA_PATH` is prepended. Only absolute existing directories
 * are kept, de-duplicated (first wins). Never throws.
 */
export async function resolveAgentEnvironment(options: ResolveAgentEnvironmentOptions = {}): Promise<AgentEnvironment> {
  if (options.launcher) return resolveRemoteEnvironment(options.launcher, options.timeoutMs);
  const baseEnv = stringEnv(options.baseEnv ?? process.env);
  const shell = options.shell ?? (await detectShell({ env: baseEnv }));

  // Apple Terminal's per-window session save/restore keys on TERM_SESSION_ID:
  // without it the probe never touches ~/.zsh_sessions.
  const probeEnv = { ...baseEnv };
  delete probeEnv.TERM_SESSION_ID;
  const probe = await runProbe(shell.path, ['-ilc', LOGIN_SHELL_PATH_COMMAND], {
    env: probeEnv,
    cwd: options.homeDir ?? os.homedir(),
    timeoutMs: options.timeoutMs ?? PROBE_TIMEOUT_MS,
  });
  const loginPath = probe.ok ? parseLoginShellPath(probe.stdout) : null;

  const resolved =
    loginPath !== null && splitPath(loginPath).length > 0
      ? splitPath(loginPath)
      : [...splitPath(baseEnv.PATH), ...standardPathDirs(options.homeDir)];
  const pathDirs = await existingUniqueDirs([...splitPath(baseEnv[EXTRA_PATH_ENV]), ...resolved]);
  return { pathDirs, env: { ...baseEnv, PATH: pathDirs.join(':') } };
}

const REMOTE_STANDARD_DIRS = ['/usr/local/bin', '/usr/bin', '/bin'];

/**
 * Behind a launcher (WSL): the login shell of the distribution is asked for
 * its PATH (`<shell> -ilc "<fixed printf>"`), entries are kept as POSIX
 * absolute paths (they cannot be stat-ed from here: the far side filters).
 */
async function resolveRemoteEnvironment(launcher: ExecLauncher, timeoutMs?: number): Promise<AgentEnvironment> {
  const shell = await detectRemoteShell(launcher);
  const probe = await runProbe(shell.path, ['-ilc', LOGIN_SHELL_PATH_COMMAND], {
    launcher,
    env: {},
    timeoutMs: timeoutMs ?? PROBE_TIMEOUT_MS,
  });
  const loginPath = probe.ok ? parseLoginShellPath(probe.stdout) : null;
  const entries = (loginPath ?? REMOTE_STANDARD_DIRS.join(':'))
    .split(':')
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith('/') && !/[\u0000-\u001f\u007f]/.test(entry))
    .map((entry) => path.posix.normalize(entry));
  const pathDirs = [...new Set(entries)];
  return { launcher, pathDirs, env: { PATH: pathDirs.join(':') } };
}
