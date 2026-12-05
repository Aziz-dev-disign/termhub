import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import * as pty from 'node-pty';
import { buildTmuxEnv, type TmuxRunner } from './tmux-cli';
import type { ClientExit, Disposable, TerminalClient, TerminalSize } from './types';
import { assertValidSize } from './validation';

/** Time given to tmux to detach the client gracefully before we signal it. */
const GRACEFUL_DETACH_TIMEOUT_MS = 1_500;
const SIGHUP_TIMEOUT_MS = 1_000;
const SIGKILL_TIMEOUT_MS = 2_000;
/** Output produced before the first onData listener is kept (bounded). */
const MAX_PENDING_CHUNKS = 1_000;

export interface SpawnClientOptions {
  runner: TmuxRunner;
  sessionName: string;
  size: TerminalSize;
  /** Called exactly once when the PTY process has exited. */
  onGone: (client: PtyTerminalClient) => void;
}

/**
 * One node-pty process running `tmux attach-session -t =<session>`.
 * Killing this process only drops a tmux client; the session is untouched.
 */
export class PtyTerminalClient implements TerminalClient {
  readonly id: string = randomUUID();
  readonly sessionName: string;
  readonly pid: number;

  private readonly runner: TmuxRunner;
  private readonly pty: pty.IPty;
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(exit: ClientExit) => void>();
  private readonly ptySubscriptions: pty.IDisposable[] = [];
  private pendingData: string[] | null = [];
  private exitInfo: ClientExit | null = null;
  private readonly exited: Promise<ClientExit>;
  private detachPromise: Promise<void> | null = null;

  constructor(options: SpawnClientOptions) {
    assertValidSize(options.size);
    this.runner = options.runner;
    this.sessionName = options.sessionName;
    this.pty = pty.spawn(
      options.runner.tmuxPath,
      ['-L', options.runner.socketName, '-u', 'attach-session', '-t', `=${options.sessionName}`],
      {
        name: 'xterm-256color',
        cols: options.size.cols,
        rows: options.size.rows,
        cwd: homedir(),
        env: buildTmuxEnv(),
      },
    );
    this.pid = this.pty.pid;

    let resolveExited: (exit: ClientExit) => void = () => undefined;
    this.exited = new Promise<ClientExit>((resolve) => {
      resolveExited = resolve;
    });

    this.ptySubscriptions.push(
      this.pty.onData((data) => this.emitData(data)),
      this.pty.onExit(({ exitCode, signal }) => {
        const exit: ClientExit = { exitCode, signal: signal ? signal : null };
        this.exitInfo = exit;
        this.pendingData = null;
        for (const sub of this.ptySubscriptions) sub.dispose();
        this.ptySubscriptions.length = 0;
        resolveExited(exit);
        options.onGone(this);
        for (const listener of [...this.exitListeners]) listener(exit);
        this.exitListeners.clear();
        this.dataListeners.clear();
      }),
    );
  }

  get isAlive(): boolean {
    return this.exitInfo === null;
  }

  write(data: string): void {
    if (this.exitInfo) return;
    this.pty.write(data);
  }

  resize(size: TerminalSize): void {
    assertValidSize(size);
    if (this.exitInfo) return;
    this.pty.resize(size.cols, size.rows);
  }

  onData(listener: (data: string) => void): Disposable {
    this.dataListeners.add(listener);
    const pending = this.pendingData;
    if (pending && pending.length > 0) {
      // Flush output received before anyone listened (e.g. tmux initial redraw),
      // asynchronously so registration itself never re-enters the caller.
      this.pendingData = null;
      queueMicrotask(() => {
        for (const chunk of pending) this.emitData(chunk);
      });
    } else {
      this.pendingData = null;
    }
    return once(() => this.dataListeners.delete(listener));
  }

  onExit(listener: (exit: ClientExit) => void): Disposable {
    const exit = this.exitInfo;
    if (exit) {
      let disposed = false;
      queueMicrotask(() => {
        if (!disposed) listener(exit);
      });
      return once(() => {
        disposed = true;
      });
    }
    this.exitListeners.add(listener);
    return once(() => this.exitListeners.delete(listener));
  }

  detach(): Promise<void> {
    this.detachPromise ??= this.performDetach();
    return this.detachPromise;
  }

  private emitData(data: string): void {
    if (this.dataListeners.size === 0) {
      if (this.pendingData) {
        this.pendingData.push(data);
        if (this.pendingData.length > MAX_PENDING_CHUNKS) this.pendingData.shift();
      }
      return;
    }
    for (const listener of [...this.dataListeners]) listener(data);
  }

  private async performDetach(): Promise<void> {
    if (this.exitInfo) return;

    // 1. Graceful: ask the tmux server to detach exactly this client.
    let detachRequested = false;
    try {
      const tty = await this.findClientTty();
      if (tty) {
        await this.runner.run(['detach-client', '-t', tty]);
        detachRequested = true;
      }
    } catch {
      // Server gone or client unknown to tmux: fall back to signals below.
    }
    if (detachRequested && (await this.waitForExit(GRACEFUL_DETACH_TIMEOUT_MS))) return;
    if (this.exitInfo) return;

    // 2. SIGHUP makes the tmux client exit; the server only loses a client.
    this.signal('SIGHUP');
    if (await this.waitForExit(SIGHUP_TIMEOUT_MS)) return;

    // 3. Last resort. node-pty reaps the child, so no zombie is left behind.
    this.signal('SIGKILL');
    await this.waitForExit(SIGKILL_TIMEOUT_MS);
  }

  /** tty of the tmux client whose pid is our PTY process (we spawn tmux directly). */
  private async findClientTty(): Promise<string | null> {
    const { stdout } = await this.runner.run(['list-clients', '-F', '#{client_pid}|#{client_tty}']);
    for (const line of stdout.split('\n')) {
      const sep = line.indexOf('|');
      if (sep <= 0) continue;
      if (Number(line.slice(0, sep)) === this.pid) {
        const tty = line.slice(sep + 1).trim();
        return tty.length > 0 ? tty : null;
      }
    }
    return null;
  }

  private signal(signal: 'SIGHUP' | 'SIGKILL'): void {
    if (this.exitInfo) return;
    try {
      this.pty.kill(signal);
    } catch {
      // ESRCH: already gone; the exit event will follow.
    }
  }

  private async waitForExit(timeoutMs: number): Promise<boolean> {
    if (this.exitInfo) return true;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const result = await Promise.race([this.exited.then(() => true as const), timeout]);
    clearTimeout(timer);
    return result;
  }
}

function once(fn: () => void): Disposable {
  let done = false;
  return {
    dispose() {
      if (done) return;
      done = true;
      fn();
    },
  };
}
