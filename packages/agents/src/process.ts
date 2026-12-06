import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

/** Default bound for every probe (`--version`, `--help`, login shell). */
export const PROBE_TIMEOUT_MS = 5_000;
/** Default cap on the captured stdout of a probe. */
export const PROBE_MAX_BUFFER = 1024 * 1024;

export interface ProbeOptions {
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
        return spawn(executable, [...args], {
          env: { ...options.env },
          cwd: options.cwd,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: true,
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
export async function findExecutable(name: string, pathDirs: readonly string[]): Promise<string | null> {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new TypeError(`Invalid executable name "${name}"`);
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
