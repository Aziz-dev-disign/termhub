import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { TerminalClient } from '../src/index';

export function uniqueSocketName(): string {
  return `termhub-test-${process.pid}-${randomBytes(4).toString('hex')}`;
}

/** Runs tmux directly on the given socket (test-side, bypassing the engine). */
export function rawTmux(tmuxPath: string, socket: string, args: readonly string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, TERM: 'xterm-256color' };
  delete env.TMUX;
  delete env.TMUX_PANE;
  return new Promise((resolve, reject) => {
    execFile(tmuxPath, ['-L', socket, '-u', ...args], { env, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(new Error(`tmux ${args.join(' ')}: ${stderr || error.message}`));
      else resolve(stdout);
    });
  });
}

export async function waitFor<T>(
  probe: () => T | undefined | false | Promise<T | undefined | false>,
  { timeoutMs = 8_000, intervalMs = 50, label = 'condition' } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Accumulates all output of a client. */
export function collectOutput(client: TerminalClient): { text: () => string } {
  let buffer = '';
  client.onData((data) => {
    buffer += data;
  });
  return { text: () => buffer };
}

export async function waitForOutput(
  output: { text: () => string },
  needle: string,
  timeoutMs = 8_000,
): Promise<void> {
  await waitFor(() => output.text().includes(needle), { timeoutMs, label: `output "${needle}"` });
}
