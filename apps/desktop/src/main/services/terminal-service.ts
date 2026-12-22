import {
  EventChannel,
  MAX_TERMINAL_CLIENTS_PER_RENDERER,
  type AckRequest,
  type AttachRequest,
  type AttachResult,
  type ResizeRequest,
  type SystemInfo,
  type TerminalAttachedEvent,
  type TerminalDataEvent,
  type TerminalDetachedEvent,
  type TerminalErrorEvent,
  type TerminalExitedEvent,
  type SetupGuide,
  type TmuxSessionDetails,
  type TmuxSessionInfo,
  type WriteRequest,
} from '@termhub/shared';
import {
  TmuxNotFoundError,
  type AttachOptions,
  type ClientExit,
  type Disposable,
  type TerminalClient,
  type TerminalEngine,
} from '@termhub/terminal-engine';
import { createLogger, describeError } from '../logger';
import { DataBatcher, DEFAULT_BATCHER_OPTIONS, type DataBatcherOptions } from './data-batcher';
import { ClientNotFoundError, TooManyClientsError } from './errors';
import { DEFAULT_FLOW_CONTROL_OPTIONS, FlowController, type FlowControlOptions } from './flow-controller';

const log = createLogger('terminal');

/** The subset of Electron's WebContents the service needs (testable). */
export interface ClientOwner {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

type EventPayloads = {
  [EventChannel.TerminalData]: TerminalDataEvent;
  [EventChannel.TerminalAttached]: TerminalAttachedEvent;
  [EventChannel.TerminalDetached]: TerminalDetachedEvent;
  [EventChannel.TerminalExited]: TerminalExitedEvent;
  [EventChannel.TerminalError]: TerminalErrorEvent;
};

interface ClientEntry {
  readonly client: TerminalClient;
  readonly owner: ClientOwner;
  readonly batcher: DataBatcher;
  /** Output flow control (unacknowledged chars -> pause/resume the PTY). */
  readonly flow: FlowController;
  readonly subscriptions: Disposable[];
  /** Set once an explicit detach/release started: exit is then expected. */
  detaching: Promise<void> | null;
}

/**
 * Phase 4: client lifecycle notifications for observers (SessionService),
 * by tmux session name. Never carries terminal data.
 * - attached: a client of this app attached the session;
 * - detached: one of this app's clients detached (session alive);
 * - exited: a client went away on its own (`sessionAlive` from the engine).
 */
export type TerminalSessionEvent =
  | { type: 'attached'; sessionName: string }
  | { type: 'detached'; sessionName: string }
  | { type: 'exited'; sessionName: string; sessionAlive: boolean };

export type TerminalSessionListener = (event: TerminalSessionEvent) => void;

/** Internal (Main-only) tmux session creation; the cwd is validated by the caller. */
export interface CreateTmuxSessionInput {
  /** Becomes `${sessionPrefix}${id}`; [A-Za-z0-9_-]{1,64}. */
  id: string;
  /** Canonical, existing directory. */
  cwd: string;
  cols: number;
  rows: number;
  /** Extra environment for the initial process (shell integration). */
  env?: Readonly<Record<string, string>>;
  /** Overrides the initial command (Windows/WSL shell history needs `bash --rcfile …`). */
  command?: readonly string[];
}

export interface TerminalServiceOptions {
  /** Builds the engine; may throw TmuxNotFoundError. Retried until it succeeds. */
  createEngine: () => TerminalEngine | Promise<TerminalEngine>;
  batcher?: DataBatcherOptions;
  flowControl?: FlowControlOptions;
  /** Options passed to engine.attach (default: engine defaults, history prefill on). */
  attachOptions?: AttachOptions;
  /**
   * Initial process of new tmux sessions as argv. Default (production): the
   * engine default, i.e. the user's login shell. Tests pin `/bin/sh`.
   */
  sessionCommand?: readonly string[];
  /**
   * Environment added to every new session (Windows/WSL: the login-shell PATH of the
   * distribution, so agents find `node` etc. like in the user's own terminal).
   * Never throws: a failure only means no extra environment.
   */
  baseSessionEnv?: () => Promise<Readonly<Record<string, string>>>;
  /** Max clients per owner (renderer). Default MAX_TERMINAL_CLIENTS_PER_RENDERER. */
  maxClientsPerOwner?: number;
}

/**
 * Owns the terminal engine and maps PTY clients to the renderer
 * (webContents) that attached them. tmux sessions are only ever killed by
 * the explicit, confirmed `killSession` command.
 */
export class TerminalService {
  private engine: TerminalEngine | null = null;
  private enginePending: Promise<TerminalEngine> | null = null;
  private readonly clients = new Map<string, ClientEntry>();
  private readonly sessionListeners = new Set<TerminalSessionListener>();
  /** Attaches in flight per owner id (counted against the per-renderer cap). */
  private readonly pendingAttaches = new Map<number, number>();

  constructor(private readonly options: TerminalServiceOptions) {}

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  /** tmux availability on the managed socket (never throws). */
  async getTmuxStatus(): Promise<SystemInfo['tmux']> {
    try {
      const engine = await this.getEngine();
      const info = await engine.getTmuxInfo();
      return { available: true, path: info.path, version: info.version };
    } catch (err) {
      if (isTmuxNotFound(err)) {
        const setup = (err as { setup?: SetupGuide }).setup;
        return { available: false, reason: err.message || 'tmux was not found', ...(setup ? { setup } : {}) };
      }
      log.warn('tmux info failed', { error: describeError(err) });
      return { available: false, reason: 'tmux could not be queried' };
    }
  }

  async listSessions(): Promise<TmuxSessionInfo[]> {
    const engine = await this.getEngine();
    const sessions = await engine.listSessions();
    return sessions.map((s) => ({
      name: s.name,
      createdAt: s.createdAt,
      attachedClients: s.attachedClients,
      windows: s.windows,
    }));
  }

  /**
   * Live details of a managed session. Owner-agnostic read: any trusted
   * renderer may query any managed session (no PTY involved).
   */
  async getSessionInfo(sessionName: string): Promise<TmuxSessionDetails> {
    const engine = await this.getEngine();
    const d = await engine.getSessionDetails(sessionName);
    return {
      name: d.name,
      createdAt: d.createdAt,
      attachedClients: d.attachedClients,
      windows: d.windows,
      activityAt: d.activityAt,
      panePid: d.panePid,
      paneCurrentCommand: d.paneCurrentCommand,
      paneCurrentPath: d.paneCurrentPath,
      paneDead: d.paneDead,
      width: d.width,
      height: d.height,
    };
  }

  /**
   * Starts the engine eagerly (TermHub config + tmux server). Never throws:
   * a missing tmux is reported later through getTmuxStatus / TMUX_NOT_FOUND,
   * and the next terminal call retries.
   */
  async initialize(): Promise<void> {
    try {
      await this.getEngine();
    } catch (err) {
      if (isTmuxNotFound(err)) log.warn('tmux not found: terminal features unavailable until it is installed');
      else log.error('terminal engine initialization failed', { error: describeError(err) });
    }
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  /**
   * Phase 4 (internal): creates a detached tmux session. Only SessionService
   * calls it, after validating the project and the working directory.
   */
  async createTmuxSession(input: CreateTmuxSessionInput): Promise<string> {
    const engine = await this.getEngine();
    const base = await (this.options.baseSessionEnv?.() ?? Promise.resolve({})).catch(() => ({}));
    const env = { ...base, ...(input.env ?? {}) };
    const sessionName = await engine.createSession({
      id: input.id,
      cwd: input.cwd,
      cols: input.cols,
      rows: input.rows,
      ...(Object.keys(env).length > 0 ? { env } : {}),
      ...(input.command ? { command: input.command } : this.options.sessionCommand ? { command: this.options.sessionCommand } : {}),
    });
    log.info('tmux session created', { sessionName });
    return sessionName;
  }

  /**
   * Phase 4: types one command line into the session as if the user typed it
   * (`send-keys -l`). The text is never logged.
   */
  async typeText(sessionName: string, text: string, options?: { enter?: boolean }): Promise<void> {
    const engine = await this.getEngine();
    await engine.typeText(sessionName, text, options);
  }

  /** Phase 4: start time of the tmux server (epoch ms), null if none runs. */
  async getServerStartedAt(): Promise<number | null> {
    const engine = await this.getEngine();
    return engine.getServerStartedAt();
  }

  /** Phase 4: observes client attach / detach / exit (no terminal data). */
  onSessionEvent(listener: TerminalSessionListener): Disposable {
    this.sessionListeners.add(listener);
    return { dispose: () => void this.sessionListeners.delete(listener) };
  }

  async attach(owner: ClientOwner, req: AttachRequest): Promise<AttachResult> {
    // Phase 9 (L8): bound the tmux control clients (processes + pipes) one
    // renderer can hold, counting attaches still in flight.
    const max = this.options.maxClientsPerOwner ?? MAX_TERMINAL_CLIENTS_PER_RENDERER;
    if (this.clientCount(owner.id) + (this.pendingAttaches.get(owner.id) ?? 0) >= max) {
      log.warn('attach refused: too many clients for this renderer', { ownerId: owner.id, max });
      throw new TooManyClientsError(max);
    }
    this.pendingAttaches.set(owner.id, (this.pendingAttaches.get(owner.id) ?? 0) + 1);
    try {
      return await this.attachClient(owner, req);
    } finally {
      const left = (this.pendingAttaches.get(owner.id) ?? 1) - 1;
      if (left > 0) this.pendingAttaches.set(owner.id, left);
      else this.pendingAttaches.delete(owner.id);
    }
  }

  /** Number of live clients owned by a renderer. */
  clientCount(ownerId: number): number {
    let count = 0;
    for (const entry of this.clients.values()) if (entry.owner.id === ownerId) count += 1;
    return count;
  }

  private async attachClient(owner: ClientOwner, req: AttachRequest): Promise<AttachResult> {
    const engine = await this.getEngine();
    const client = await engine.attach(req.sessionName, { cols: req.cols, rows: req.rows }, this.options.attachOptions);

    // The owner may have gone away while the PTY was spawning.
    if (owner.isDestroyed()) {
      await client.detach().catch(() => undefined);
      throw new ClientNotFoundError(client.id);
    }

    const flow = new FlowController(client, this.options.flowControl ?? DEFAULT_FLOW_CONTROL_OPTIONS);
    const entry: ClientEntry = {
      client,
      owner,
      flow,
      batcher: new DataBatcher((data) => {
        // Counted when actually sent (history prefill included): this is
        // exactly what the renderer will acknowledge.
        flow.onSent(data.length);
        this.emit(owner, EventChannel.TerminalData, { clientId: client.id, data });
      }, this.options.batcher ?? DEFAULT_BATCHER_OPTIONS),
      subscriptions: [],
      detaching: null,
    };
    entry.subscriptions.push(
      client.onData((data) => entry.batcher.push(data)),
      client.onExit((exit) => this.handleClientExit(entry, exit)),
    );
    this.clients.set(client.id, entry);

    log.info('client attached', { clientId: client.id, sessionName: client.sessionName });
    this.emit(owner, EventChannel.TerminalAttached, {
      clientId: client.id,
      sessionName: client.sessionName,
    });
    this.notify({ type: 'attached', sessionName: client.sessionName });
    return { clientId: client.id, sessionName: client.sessionName };
  }

  /** Explicit detach requested by the renderer. The tmux session survives. */
  async detach(owner: ClientOwner, clientId: string): Promise<void> {
    const entry = this.getOwnedEntry(owner, clientId);
    await this.detachEntry(entry, { notify: true });
  }

  write(owner: ClientOwner, req: WriteRequest): void {
    const entry = this.getOwnedEntry(owner, req.clientId);
    if (entry.detaching) return;
    entry.client.write(req.data);
  }

  resize(owner: ClientOwner, req: ResizeRequest): void {
    const entry = this.getOwnedEntry(owner, req.clientId);
    if (entry.detaching) return;
    entry.client.resize({ cols: req.cols, rows: req.rows });
  }

  /**
   * Flow control acknowledgement. Acks for unknown clients, clients owned by
   * another renderer or clients being detached are silently ignored (they can
   * legitimately arrive after a detach/exit).
   */
  ack(owner: ClientOwner, req: AckRequest): void {
    const entry = this.clients.get(req.clientId);
    if (!entry || entry.owner.id !== owner.id || entry.detaching) return;
    entry.flow.onAck(req.bytes);
  }

  /**
   * Explicit, destructive stop of a managed tmux session (kills its
   * processes). The caller must have obtained user confirmation (enforced by
   * the IPC schema: `confirm: true`). The engine refuses non-managed names.
   *
   * This app's clients attached to the session are NOT detached beforehand:
   * they exit naturally when tmux destroys the session, and each owner gets
   * `terminal:exited { sessionAlive: false }`. Their flow control is released
   * first so that a paused PTY can observe its own exit.
   */
  async killSession(sessionName: string): Promise<void> {
    const engine = await this.getEngine();
    for (const entry of this.clients.values()) {
      if (entry.client.sessionName === sessionName) entry.flow.dispose();
    }
    log.info('killing session (explicit user request)', { sessionName });
    await engine.killSession(sessionName);
    log.info('session killed', { sessionName });
  }

  /**
   * Detaches every client owned by a renderer that crashed, reloaded or was
   * destroyed. No events are sent (the renderer state is gone).
   */
  async releaseOwner(ownerId: number): Promise<void> {
    const owned = [...this.clients.values()].filter((e) => e.owner.id === ownerId);
    if (owned.length === 0) return;
    log.info('releasing clients of renderer', { ownerId, count: owned.length });
    await Promise.allSettled(owned.map((e) => this.detachEntry(e, { notify: false })));
  }

  /** App quit / last window closed: detach every client. Never kills sessions. */
  async detachAll(): Promise<void> {
    const entries = [...this.clients.values()];
    await Promise.allSettled(entries.map((e) => this.detachEntry(e, { notify: false })));
    if (this.engine) await this.engine.detachAll();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private async getEngine(): Promise<TerminalEngine> {
    if (this.engine) return this.engine;
    if (!this.enginePending) {
      this.enginePending = (async () => {
        try {
          const engine = await this.options.createEngine();
          this.engine = engine;
          return engine;
        } finally {
          // On failure (e.g. tmux missing) a later call retries.
          this.enginePending = null;
        }
      })();
    }
    return this.enginePending;
  }

  private getOwnedEntry(owner: ClientOwner, clientId: string): ClientEntry {
    const entry = this.clients.get(clientId);
    // A renderer can only drive the clients it attached itself.
    if (!entry || entry.owner.id !== owner.id) throw new ClientNotFoundError(clientId);
    return entry;
  }

  private detachEntry(entry: ClientEntry, opts: { notify: boolean }): Promise<void> {
    if (entry.detaching) return entry.detaching;
    const { client, owner } = entry;
    entry.detaching = (async () => {
      entry.batcher.dispose({ flush: opts.notify });
      // Resume a paused PTY so the tmux client can process the detach.
      entry.flow.dispose();
      try {
        await client.detach();
      } finally {
        this.cleanup(entry);
      }
      log.info('client detached', { clientId: client.id, sessionName: client.sessionName });
      this.notify({ type: 'detached', sessionName: client.sessionName });
      if (opts.notify) {
        this.emit(owner, EventChannel.TerminalDetached, {
          clientId: client.id,
          sessionName: client.sessionName,
        });
      }
    })();
    return entry.detaching;
  }

  private handleClientExit(entry: ClientEntry, exit: ClientExit): void {
    // Expected exit caused by our own detach: reported as `detached` instead.
    if (entry.detaching || !this.clients.has(entry.client.id)) return;
    const { client, owner } = entry;
    entry.batcher.dispose({ flush: true });
    this.cleanup(entry);
    log.info('client exited', {
      clientId: client.id,
      sessionName: client.sessionName,
      exitCode: exit.exitCode,
      sessionAlive: exit.sessionAlive,
    });
    this.emit(owner, EventChannel.TerminalExited, {
      clientId: client.id,
      sessionName: client.sessionName,
      exitCode: exit.exitCode,
      signal: exit.signal,
      sessionAlive: exit.sessionAlive,
    });
    this.notify({ type: 'exited', sessionName: client.sessionName, sessionAlive: exit.sessionAlive });
  }

  private notify(event: TerminalSessionEvent): void {
    for (const listener of [...this.sessionListeners]) {
      try {
        listener(event);
      } catch (err) {
        // An observer must never break the terminal flow.
        log.warn('session event listener failed', { type: event.type, error: describeError(err) });
      }
    }
  }

  private cleanup(entry: ClientEntry): void {
    for (const sub of entry.subscriptions.splice(0)) {
      try {
        sub.dispose();
      } catch {
        // Listener disposal must never break cleanup.
      }
    }
    entry.batcher.dispose({ flush: false });
    entry.flow.dispose();
    this.clients.delete(entry.client.id);
  }

  private emit<C extends keyof EventPayloads>(owner: ClientOwner, channel: C, payload: EventPayloads[C]): void {
    if (owner.isDestroyed()) return;
    try {
      owner.send(channel, payload);
    } catch (err) {
      log.warn('failed to send event to renderer', { channel, error: describeError(err) });
    }
  }

  /** Reports an asynchronous error to a renderer (e.g. failed write). */
  reportError(owner: ClientOwner, clientId: string | null, message: string): void {
    this.emit(owner, EventChannel.TerminalError, { clientId, message });
  }
}

function isTmuxNotFound(err: unknown): err is Error {
  return err instanceof TmuxNotFoundError || (err instanceof Error && err.name === 'TmuxNotFoundError');
}
