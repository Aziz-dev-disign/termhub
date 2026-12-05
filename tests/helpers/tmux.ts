import { execFile } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Same lookup order as a typical macOS setup (Homebrew Apple Silicon, Intel, system). */
export function resolveTmuxBinary(): string {
  const candidates = [
    process.env.TERMHUB_TMUX_BIN,
    '/opt/homebrew/bin/tmux',
    '/usr/local/bin/tmux',
    '/usr/bin/tmux',
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return 'tmux';
}

/** Unique, validated socket name for one test file run (^[A-Za-z0-9_-]{1,64}$). */
export function uniqueSocketName(prefix = 'termhub_e2e'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const name = `${prefix}_${process.pid}_${Date.now().toString(36)}_${rand}`;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error(`Invalid socket name: ${name}`);
  return name;
}

export interface TmuxResult {
  stdout: string;
  stderr: string;
  code: number;
}

/**
 * Thin tmux CLI wrapper bound to a single socket. Always argv-based
 * (execFile, never a shell) and always `-L <socket>` so tests can never touch
 * the real `termhub` socket or the user's default tmux server.
 */
export class TmuxHelper {
  readonly bin = resolveTmuxBinary();

  constructor(readonly socket: string) {
    if (socket === 'termhub' || socket === 'default') {
      throw new Error(`Refusing to use a non-test tmux socket: ${socket}`);
    }
  }

  async run(args: string[]): Promise<TmuxResult> {
    try {
      const { stdout, stderr } = await execFileAsync(this.bin, ['-L', this.socket, '-u', ...args], {
        timeout: 10_000,
        env: { ...process.env, LANG: process.env.LANG ?? 'en_US.UTF-8' },
      });
      return { stdout, stderr, code: 0 };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; code?: number | string };
      return {
        stdout: e.stdout ?? '',
        stderr: e.stderr ?? String(err),
        code: typeof e.code === 'number' ? e.code : 1,
      };
    }
  }

  /** Session names on the test socket (empty when no server is running). */
  async listSessions(): Promise<string[]> {
    const r = await this.run(['list-sessions', '-F', '#{session_name}']);
    if (r.code !== 0) return [];
    return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  }

  async hasSession(name: string): Promise<boolean> {
    const r = await this.run(['has-session', '-t', `=${name}`]);
    return r.code === 0;
  }

  /** Visible pane content (plus `-S` lines of scrollback). */
  async capturePane(name: string, scrollback = 200): Promise<string> {
    const r = await this.run(['capture-pane', '-p', '-J', '-S', `-${scrollback}`, '-t', `=${name}:`]);
    if (r.code !== 0) throw new Error(`capture-pane failed for ${name}: ${r.stderr}`);
    return r.stdout;
  }

  /** PID of the first pane's process (the login shell). */
  async panePid(name: string): Promise<number> {
    const r = await this.run(['list-panes', '-t', `=${name}:`, '-F', '#{pane_pid}']);
    if (r.code !== 0) throw new Error(`list-panes failed for ${name}: ${r.stderr}`);
    const pid = Number.parseInt(r.stdout.split('\n')[0] ?? '', 10);
    if (!Number.isInteger(pid) || pid <= 0) throw new Error(`No pane pid for ${name}: ${r.stdout}`);
    return pid;
  }

  /** Number of tmux clients currently attached to the session. */
  async clientCount(name: string): Promise<number> {
    const r = await this.run(['list-clients', '-t', `=${name}`, '-F', '#{client_name}']);
    if (r.code !== 0) return 0;
    return r.stdout.split('\n').filter((l) => l.trim()).length;
  }

  /** Kill ONLY this test socket's server. Safe to call when no server exists. */
  async killServer(): Promise<void> {
    await this.run(['kill-server']);
    // tmux may leave the dead socket file behind: remove it (test socket only).
    const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
    const dir = process.env.TMUX_TMPDIR ?? '/private/tmp';
    rmSync(path.join(dir, `tmux-${uid}`, this.socket), { force: true });
  }
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Parent PID of a process via `ps` (argv, no shell). */
export async function parentPid(pid: number): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)]);
    const ppid = Number.parseInt(stdout.trim(), 10);
    return Number.isInteger(ppid) ? ppid : null;
  } catch {
    return null;
  }
}
