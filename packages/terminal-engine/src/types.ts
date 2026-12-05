/**
 * Public contract of the terminal engine. Owned by the Tech Lead: implementers
 * must not change these signatures without coordination.
 *
 * The engine runs in the Electron Main process (or plain Node for tests).
 * It never touches Electron APIs.
 */

export interface Disposable {
  dispose(): void;
}

export interface TerminalEngineOptions {
  /** Absolute path to tmux. If omitted, resolved via resolveTmuxPath(). */
  tmuxPath?: string;
  /** Dedicated tmux socket name (`tmux -L <socketName>`). Default: 'termhub'. */
  socketName?: string;
  /** Prefix of managed session names. Default: 'termhub_'. */
  sessionPrefix?: string;
}

export interface TmuxInfo {
  path: string;
  /** e.g. "3.8" */
  version: string;
}

export interface ManagedTmuxSession {
  name: string;
  /** Epoch milliseconds. */
  createdAt: number;
  attachedClients: number;
  windows: number;
}

export interface CreateTmuxSessionOptions {
  /** Stable id; session name becomes `${sessionPrefix}${id}`. Must match [A-Za-z0-9_-]{1,64}. */
  id: string;
  /** Absolute existing directory. */
  cwd: string;
  cols: number;
  rows: number;
  /**
   * Command to run as the session's initial process, as argv (no shell
   * interpolation). Default: the user's login shell ($SHELL or /bin/zsh) with `-l`.
   */
  command?: readonly string[];
}

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface ClientExit {
  exitCode: number;
  signal: number | null;
}

/** One visual terminal = one node-pty process running `tmux attach-session`. */
export interface TerminalClient {
  readonly id: string;
  readonly sessionName: string;
  readonly pid: number;
  write(data: string): void;
  resize(size: TerminalSize): void;
  onData(listener: (data: string) => void): Disposable;
  onExit(listener: (exit: ClientExit) => void): Disposable;
  /**
   * Detach this client from tmux WITHOUT killing the tmux session, then make
   * sure the PTY process is gone. Idempotent.
   */
  detach(): Promise<void>;
}

export interface TerminalEngine {
  readonly socketName: string;
  readonly sessionPrefix: string;
  getTmuxInfo(): Promise<TmuxInfo>;
  /** Creates a detached tmux session. Returns the session name. */
  createSession(options: CreateTmuxSessionOptions): Promise<string>;
  /** Lists ONLY sessions whose name starts with sessionPrefix on the dedicated socket. */
  listSessions(): Promise<ManagedTmuxSession[]>;
  hasSession(name: string): Promise<boolean>;
  /** Explicit stop. Throws SessionNotManagedError for any non-managed name. */
  killSession(name: string): Promise<void>;
  /** Spawns a PTY client attached to an existing managed session. */
  attach(name: string, size: TerminalSize): Promise<TerminalClient>;
  getClient(id: string): TerminalClient | undefined;
  /** Detaches all live clients (app quit). Never kills tmux sessions. */
  detachAll(): Promise<void>;
}

export class TmuxNotFoundError extends Error {
  override readonly name = 'TmuxNotFoundError';
}
export class SessionNotFoundError extends Error {
  override readonly name = 'SessionNotFoundError';
}
export class SessionNotManagedError extends Error {
  override readonly name = 'SessionNotManagedError';
}
