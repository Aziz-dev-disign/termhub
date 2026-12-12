import { spawn } from 'node:child_process';

/** Default bound for one git invocation. */
export const GIT_TIMEOUT_MS = 10_000;
/** Default cap on the captured stdout of one git invocation. */
export const GIT_MAX_STDOUT = 8 * 1024 * 1024;
/** stderr is kept only to classify failures (never logged, never returned to the renderer). */
const STDERR_CAP = 4096;

export interface RunOptions {
  env: Readonly<Record<string, string>>;
  timeoutMs?: number;
  maxBuffer?: number;
  /**
   * Aborting kills the whole process group and resolves `{ ok: false, reason:
   * 'aborted' }`. An already-aborted signal never spawns anything.
   */
  signal?: AbortSignal;
  /** Also return the raw stdout bytes (exact UTF-8 validation by the caller). */
  keepBytes?: boolean;
}

export type RunResult =
  | { ok: true; stdout: string; bytes?: Buffer }
  | { ok: false; reason: 'timeout' | 'spawn-failed' | 'max-buffer' | 'aborted' }
  | { ok: false; reason: 'exit-code'; code: number | null; stderr: string };

/**
 * Runs `executable args...` (argv array, never a shell string), stdin ignored,
 * in its own process group so that a timeout / overflow kills every
 * descendant (hooks, fsmonitor, submodule children). Never throws.
 */
export function runCommand(executable: string, args: readonly string[], options: RunOptions): Promise<RunResult> {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  const maxBuffer = options.maxBuffer ?? GIT_MAX_STDOUT;
  return new Promise((resolve) => {
    if (options.signal?.aborted) {
      resolve({ ok: false, reason: 'aborted' });
      return;
    }
    let settled = false;
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(executable, [...args], {
        env: { ...options.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        windowsHide: true,
        shell: false,
      });
    } catch {
      resolve({ ok: false, reason: 'spawn-failed' });
      return;
    }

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

    const finish = (result: RunResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = (): void => {
      killGroup();
      finish({ ok: false, reason: 'aborted' });
    };

    const timer = setTimeout(() => {
      killGroup();
      finish({ ok: false, reason: 'timeout' });
    }, timeoutMs);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBuffer) {
        killGroup();
        finish({ ok: false, reason: 'max-buffer' });
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < STDERR_CAP) stderr += chunk.toString('utf8').slice(0, STDERR_CAP - stderr.length);
    });
    child.on('error', () => finish({ ok: false, reason: 'spawn-failed' }));
    child.on('close', (code) => {
      if (code === 0) {
        const bytes = Buffer.concat(chunks);
        finish(options.keepBytes ? { ok: true, stdout: bytes.toString('utf8'), bytes } : { ok: true, stdout: bytes.toString('utf8') });
      } else {
        finish({ ok: false, reason: 'exit-code', code, stderr });
      }
    });
  });
}
