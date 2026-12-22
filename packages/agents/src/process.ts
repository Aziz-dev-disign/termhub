import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ExecLauncher } from './types';

/** Default bound for every probe (`--version`, `--help`, login shell). */
export const PROBE_TIMEOUT_MS = 5_000;
/** Default cap on the captured stdout of a probe. */
export const PROBE_MAX_BUFFER = 1024 * 1024;

export interface ProbeOptions {
  /** Run behind a launcher: `env` is then forwarded as `env K=V…` on the other side. */
  launcher?: ExecLauncher;
  env: Readonly<Record<string, string>>;
  cwd?: string;
  timeoutMs?: number;
  maxBuffer?: number;
}

export type ProbeResult =
  | { ok: true; stdout: string }
  | { ok: false; reason: 'timeout' | 'spawn-failed' | 'exit-code' | 'max-buffer'; detail: string };

/**
 * Runs `executable args...` (argv, never a shell string) with stdin ignored,
 * bounded by a timeout and a stdout cap. The child gets its own process group
 * so that a timeout kills its descendants too (a hanging script's `sleep`
 * would otherwise keep the pipes open). Never throws; never logs the output.
 * stderr is drained and discarded.
 */
export function runProbe(executable: string, args: readonly string[], options: ProbeOptions): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxBuffer = options.maxBuffer ?? PROBE_MAX_BUFFER;
  return new Promise((resolve) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let size = 0;

    const child = (() => {
      try {
        const spec = options.launcher
          ? launchedCommand(options.launcher, executable, args, options.env)
          : { file: executable, args: [...args], env: { ...options.env } };
        return spawn(spec.file, spec.args, {
          env: spec.env,
          cwd: options.cwd,
          stdio: ['ignore', 'pipe', 'pipe'],
          // A process group only exists on POSIX hosts (Windows: plain kill).
          detached: process.platform !== 'win32',
          windowsHide: true,
        });
      } catch (error) {
        resolve({ ok: false, reason: 'spawn-failed', detail: error instanceof Error ? error.message : String(error) });
        return null;
      }
    })();
    if (!child) return;

    const killGroup = (): void => {
      if (child.pid === undefined) return;
      if (process.platform === 'win32') {
        try {
          child.kill();
        } catch {
          // already gone
        }
        return;
      }
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
      }
    };

    const finish = (result: ProbeResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      killGroup();
      finish({ ok: false, reason: 'timeout', detail: `timed out after ${timeoutMs} ms` });
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBuffer) {
        killGroup();
        finish({ ok: false, reason: 'max-buffer', detail: `output exceeded ${maxBuffer} bytes` });
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.resume();
    child.on('error', (error) => {
      finish({ ok: false, reason: 'spawn-failed', detail: error.message });
    });
    child.on('close', (code, signal) => {
      if (code === 0) {
        finish({ ok: true, stdout: Buffer.concat(chunks).toString('utf8') });
      } else {
        finish({
          ok: false,
          reason: 'exit-code',
          detail: signal ? `terminated by ${signal}` : `exited with code ${String(code)}`,
        });
      }
    });
  });
}

/**
 * First `<dir>/<name>` (in PATH order) whose realpath is a regular file and
 * that is executable by the current user. Returns the PATH-entry path (not the
 * symlink target, which changes on self-updates), or null.
 */
export async function findExecutable(
  name: string,
  pathDirs: readonly string[],
  launcher?: ExecLauncher,
): Promise<string | null> {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new TypeError(`Invalid executable name "${name}"`);
  if (launcher) return findExecutableThrough(launcher, name, pathDirs);
  for (const dir of pathDirs) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    try {
      const resolved = await realpath(candidate);
      const info = await stat(resolved);
      if (!info.isFile()) continue;
      await access(resolved, fsConstants.X_OK);
      return candidate;
    } catch {
      // missing, dangling link, not executable: try the next directory
    }
  }
  return null;
}

/** Removes ANSI escape sequences (colors) from CLI output before parsing. */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '');
}

/** The command line that runs `executable args` behind a launcher, with `env` set by env(1) on the far side. */
export function launchedCommand(
  launcher: ExecLauncher,
  executable: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): { file: string; args: string[]; env: Record<string, string> } {
  // Only what the probe needs crosses over (PATH, NO_COLOR): the host environment is not the Linux one.
  const forwarded = Object.entries(env)
    .filter(([key]) => key === 'PATH' || key === 'NO_COLOR' || key === 'LANG')
    .map(([key, value]) => `${key}=${value}`);
  return {
    file: launcher.file,
    args: [...launcher.prefixArgs, 'env', ...forwarded, executable, ...args],
    env: { ...process.env } as Record<string, string>,
  };
}

/** FIXED script (nothing interpolated): first `$dir/$name` that is an executable regular file. */
const FIND_SCRIPT = 'name=$1; shift; for d in "$@"; do if [ -f "$d/$name" ] && [ -x "$d/$name" ]; then printf %s "$d/$name"; exit 0; fi; done; exit 1';

async function findExecutableThrough(launcher: ExecLauncher, name: string, pathDirs: readonly string[]): Promise<string | null> {
  const dirs = pathDirs.filter((dir) => dir.startsWith('/') && !/[\u0000-\u001f\u007f]/.test(dir));
  if (dirs.length === 0) return null;
  const result = await runProbe('sh', ['-c', FIND_SCRIPT, 'termhub-find', name, ...dirs], {
    launcher,
    env: {},
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  if (!result.ok) return null;
  const found = result.stdout.trim();
  return found.startsWith('/') ? found : null;
}
