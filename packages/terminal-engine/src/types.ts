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

import type { TmuxLauncher } from './tmux-cli';

export interface TerminalEngineOptions {
  /** Absolute path to tmux. If omitted, resolved via resolveTmuxPath(). */
  tmuxPath?: string;
  /** Dedicated tmux socket name (`tmux -L <socketName>`). Default: 'termhub'. */
  socketName?: string;
  /** Prefix of managed session names. Default: 'termhub_'. */
  sessionPrefix?: string;
  /**
   * Absolute path of the TermHub-owned tmux config (Phase 3 decision: the
   * user's ~/.tmux.conf is NOT loaded on the TermHub socket). Passed as
   * `-f <configFile>` to every tmux invocation and re-applied with
   * `source-file` by ensureServer(). Content comes from buildTmuxConfig().
   */
  configFile?: string;
  /**
   * Runs tmux through another program (see TmuxLauncher). With a launcher,
   * `tmuxPath` is the tmux name/path as seen by that program (default `tmux`).
   */
  launcher?: TmuxLauncher;
  /**
   * The caller validates `cwd` and `configFile` itself: they may be paths of
   * another filesystem namespace than this process's (no local stat/isAbsolute
   * check of the working directory). Default: false.
   */
  trustPaths?: boolean;
  /**
   * Translates paths between the caller's namespace and the one tmux sees
   * (Windows <-> WSL). `toEngine` is applied to session working directories,
   * `fromEngine` to paths read back from tmux. Default: identity.
   */
  pathMapper?: EnginePathMapper;
}

export interface EnginePathMapper {
  toEngine(callerPath: string): string;
  fromEngine(enginePath: string): string;
}

/** Detailed live state of one managed session (`display-message -p` / list-panes). */
export interface ManagedTmuxSessionDetails extends ManagedTmuxSession {
  /** Epoch milliseconds of last activity in the session. */
  activityAt: number;
  /** PID of the pane's initial process (shell or agent). */
  panePid: number;
  /** Foreground command name in the pane (e.g. "zsh", "node"). */
  paneCurrentCommand: string;
  /** Current working directory of the pane process. */
  paneCurrentPath: string;
  /** true if the pane's process exited but the pane is kept (remain-on-exit). */
  paneDead: boolean;
  width: number;
  height: number;
}

export interface AttachOptions {
  /**
   * Prefill the client's data stream with the pane history (scrollback above
   * the visible screen, with escape sequences) BEFORE live output, so the
   * renderer's native scrollback contains past output after re-attach.
   * Default: true.
   */
  includeHistory?: boolean;
  /** Max history lines to prefill. Default: 5000. */
  historyLines?: number;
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
  /**
   * Extra environment variables for the session's initial process (tmux
   * `new-session -e`, tmux >= 3.2). Names must match [A-Za-z_][A-Za-z0-9_]*;
   * values must not contain NUL or newlines.
   */
  env?: Readonly<Record<string, string>>;
}

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface ClientExit {
  exitCode: number;
  signal: number | null;
  /**
   * Whether the tmux session still exists right after the client exited:
   * true = client was detached/disconnected (session alive);
   * false = the session ended (its process exited or it was killed).
   */
  sessionAlive: boolean;
}

/**
 * One visual terminal = one tmux CONTROL-MODE client (`tmux -C attach-session`,
 * Phase 3 decision: lossless pane output for native xterm.js scrollback).
 * The data stream is the exact pane output, prefixed on attach by a snapshot
 * (history + screen + terminal modes) that reconstructs the current state.
 */
export interface TerminalClient {
  readonly id: string;
  readonly sessionName: string;
  /** PID of the tmux control client process (not the pane process). */
  readonly pid: number;
  write(data: string): void;
  resize(size: TerminalSize): void;
  onData(listener: (data: string) => void): Disposable;
  onExit(listener: (exit: ClientExit) => void): Disposable;
  /**
   * Flow control: stop reading the control client's output (backpressure via
   * the pipe; lossless — tmux buffers the backlog in server memory). Idempotent.
   */
  pause(): void;
  /** Flow control: resume reading the client's output. Idempotent. */
  resume(): void;
  /**
   * Detach this client from tmux WITHOUT killing the tmux session, then make
   * sure the client process is gone. Idempotent.
   */
  detach(): Promise<void>;
}

export interface TerminalEngine {
  readonly socketName: string;
  readonly sessionPrefix: string;
  getTmuxInfo(): Promise<TmuxInfo>;
  /** true if a tmux server is running on the dedicated socket. Never starts one. */
  isServerRunning(): Promise<boolean>;
  /**
   * Starts the server on the dedicated socket if needed (with configFile) and
   * (re)applies the TermHub config to a running server. Idempotent. Never
   * kills sessions.
   */
  ensureServer(): Promise<void>;
  /** Throws SessionNotManagedError / SessionNotFoundError. */
  getSessionDetails(name: string): Promise<ManagedTmuxSessionDetails>;
  /** Creates a detached tmux session. Returns the session name. */
  createSession(options: CreateTmuxSessionOptions): Promise<string>;
  /** Lists ONLY sessions whose name starts with sessionPrefix on the dedicated socket. */
  listSessions(): Promise<ManagedTmuxSession[]>;
  hasSession(name: string): Promise<boolean>;
  /** Explicit stop. Throws SessionNotManagedError for any non-managed name. */
  killSession(name: string): Promise<void>;
  /**
   * Phase 4. Types `text` literally into the session's active pane (as if the
   * user typed it: `send-keys -l`, never interpreted by TermHub or a shell
   * built by TermHub), then presses Enter when `options.enter` is true.
   * `text` must not contain control characters (no newline: one command line).
   * Throws SessionNotManagedError / SessionNotFoundError / TypeError.
   */
  typeText(name: string, text: string, options?: { enter?: boolean }): Promise<void>;
  /**
   * Phase 4. Start time (epoch ms) of the tmux server on the dedicated socket,
   * or null when no server is running. Never starts a server. Used by
   * reconciliation: a session last seen before the current server started was
   * lost with the previous server (reboot, kill-server) rather than exited.
   */
  getServerStartedAt(): Promise<number | null>;
  /** Spawns a control-mode client attached to an existing managed session. */
  attach(name: string, size: TerminalSize, options?: AttachOptions): Promise<TerminalClient>;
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
