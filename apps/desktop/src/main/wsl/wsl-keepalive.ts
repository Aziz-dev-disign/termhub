import { execFile, spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import type { Logger } from '../logger';
import { describeError } from '../logger';

/**
 * WSL stops a distribution (and the processes in it, tmux included) when no
 * `wsl.exe` session is attached to it. TermHub's own control clients are such
 * sessions, but they are all closed when TermHub quits: the persistence rule
 * ("quitting TermHub keeps the tmux sessions") would then depend on WSL's idle
 * policy. This keeps ONE hidden, detached `wsl.exe … sleep` per distribution
 * that outlives TermHub, so the distribution stays up.
 *
 * - It runs nothing else, uses no CPU, and `wsl --terminate <distro>` or
 *   `wsl --shutdown` still stop it (the user stays in control).
 * - Its Windows pid is remembered so a relaunch of TermHub does not pile up
 *   another one (the pid is checked to still be a `wsl.exe`).
 * Never throws: a failure only means the distribution may idle out.
 */
export const KEEPALIVE_SLEEP_SECONDS = '2147483647';

export interface KeepAliveDeps {
  launcher: { file: string; prefixArgs: readonly string[] };
  /** File remembering the pid of the keepalive host process. */
  stateFile: string;
  logger: Logger;
  /** Test seams. */
  isAliveWslHost?: (pid: number) => Promise<boolean>;
  spawnHost?: (file: string, args: string[]) => number | undefined;
}

export function defaultIsAliveWslHost(pid: number): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
      resolve(!error && /"wsl\.exe"/i.test(stdout));
    });
  });
}

function defaultSpawnHost(file: string, args: string[]): number | undefined {
  const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => undefined);
  child.unref();
  return child.pid;
}

export async function ensureWslKeepAlive(deps: KeepAliveDeps): Promise<'started' | 'already' | 'failed'> {
  try {
    const alive = deps.isAliveWslHost ?? defaultIsAliveWslHost;
    const previous = await readFile(deps.stateFile, 'utf8')
      .then((text) => (JSON.parse(text) as { pid?: unknown }).pid)
      .catch(() => undefined);
    if (typeof previous === 'number' && Number.isInteger(previous) && previous > 0 && (await alive(previous))) return 'already';
    const pid = (deps.spawnHost ?? defaultSpawnHost)(deps.launcher.file, [...deps.launcher.prefixArgs, 'sleep', KEEPALIVE_SLEEP_SECONDS]);
    if (pid === undefined) return 'failed';
    await writeFile(deps.stateFile, JSON.stringify({ pid }), 'utf8');
    deps.logger.info('WSL keepalive started');
    return 'started';
  } catch (error) {
    deps.logger.warn('WSL keepalive could not be started', { error: describeError(error) });
    return 'failed';
  }
}
