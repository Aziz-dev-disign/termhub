import { constants as fsConstants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { runCommand } from './runner';

/** TEST-ONLY hook (Main): absolute path of the git executable to use. */
export const GIT_PATH_ENV = 'TERMHUB_GIT_PATH';

/** macOS: Apple's stub, which asks to install the Command Line Tools when they are missing. */
export const APPLE_GIT_SHIM = '/usr/bin/git';
export const XCODE_SELECT = '/usr/bin/xcode-select';

export const REASON_NOT_INSTALLED = 'Git is not installed (no git executable was found on the PATH).';
export const REASON_CLT_MISSING =
  'Git needs the Xcode Command Line Tools, which are not installed. Run "xcode-select --install" in a terminal to install them.';
export const REASON_OVERRIDE_INVALID = 'TERMHUB_GIT_PATH does not point to an executable file (absolute path required).';

export type GitLocation = { ok: true; executable: string } | { ok: false; reason: string };

export interface LocateGitOptions {
  /** PATH directories in order (login-shell PATH). */
  pathDirs: readonly string[];
  /** Environment for the `xcode-select -p` probe (DEVELOPER_DIR is honoured, as the shim does). */
  env: Readonly<Record<string, string>>;
  /** TERMHUB_GIT_PATH value (tests only). undefined = not set. */
  explicitPath?: string;
  /** Overridable for tests. */
  shimPath?: string;
  xcodeSelectPath?: string;
}

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    const resolved = await realpath(file);
    if (!(await stat(resolved)).isFile()) return false;
    await access(resolved, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findOnPath(pathDirs: readonly string[]): Promise<string | null> {
  for (const dir of pathDirs) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, process.platform === 'win32' ? 'git.exe' : 'git');
    if (await isExecutableFile(candidate)) return candidate;
  }
  return null;
}

async function realpathOrSelf(file: string): Promise<string> {
  try {
    return await realpath(file);
  } catch {
    return file;
  }
}

/**
 * True when the developer directory selected for the Apple shim contains a
 * real git. Uses `xcode-select -p` (a real binary, not a shim: it never shows
 * the install dialog; exit 2 when no developer directory is set) and then
 * checks `<dir>/usr/bin/git` (same layout for the CLT and Xcode.app). The shim
 * itself is NEVER executed when this returns false.
 */
export async function appleDeveloperGitAvailable(
  env: Readonly<Record<string, string>>,
  xcodeSelectPath: string = XCODE_SELECT,
): Promise<boolean> {
  const result = await runCommand(xcodeSelectPath, ['-p'], { env, timeoutMs: 5_000, maxBuffer: 64 * 1024 });
  if (!result.ok) return false;
  const dir = result.stdout.trim();
  if (!path.isAbsolute(dir)) return false;
  return isExecutableFile(path.join(dir, 'usr', 'bin', 'git'));
}

/**
 * Chooses the git executable without running it:
 * 1. TERMHUB_GIT_PATH (tests): must be absolute and executable, else unavailable;
 * 2. else the first `git` on the login-shell PATH (Homebrew git first, as in
 *    the user's terminal), else /usr/bin/git;
 * 3. if the choice is Apple's /usr/bin/git shim, the developer tools are
 *    checked first so that the "install the Command Line Tools" dialog is never
 *    triggered by TermHub.
 */
export async function locateGit(options: LocateGitOptions): Promise<GitLocation> {
  const shimPath = options.shimPath ?? APPLE_GIT_SHIM;
  let candidate: string | null;
  if (options.explicitPath !== undefined) {
    if (!path.isAbsolute(options.explicitPath) || !(await isExecutableFile(options.explicitPath))) {
      return { ok: false, reason: REASON_OVERRIDE_INVALID };
    }
    candidate = options.explicitPath;
  } else {
    candidate = (await findOnPath(options.pathDirs)) ?? ((await isExecutableFile(shimPath)) ? shimPath : null);
  }
  if (candidate === null) return { ok: false, reason: REASON_NOT_INSTALLED };

  if ((await realpathOrSelf(candidate)) === (await realpathOrSelf(shimPath))) {
    if (!(await appleDeveloperGitAvailable(options.env, options.xcodeSelectPath))) {
      return { ok: false, reason: REASON_CLT_MISSING };
    }
  }
  return { ok: true, executable: candidate };
}
