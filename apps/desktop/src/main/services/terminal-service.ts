import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import {
  EventChannel,
  type AttachRequest,
  type AttachResult,
  type CreateSessionRequest,
  type CreateSessionResult,
  type EventChannelName,
  type ResizeRequest,
  type SystemInfo,
  type TerminalAttachedEvent,
  type TerminalDataEvent,
  type TerminalDetachedEvent,
  type TerminalErrorEvent,
  type TerminalExitedEvent,
  type TmuxSessionInfo,
  type WriteRequest,
} from '@termhub/shared';
import {
  TmuxNotFoundError,
  type Disposable,
  type TerminalClient,
  type TerminalEngine,
} from '@termhub/terminal-engine';
import { createLogger, describeError } from '../logger';
import { DataBatcher, DEFAULT_BATCHER_OPTIONS, type DataBatcherOptions } from './data-batcher';
import { ClientNotFoundError, InvalidRequestError } from './errors';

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
  readonly subscriptions: Disposable[];
  /** Set once an explicit detach/release started: exit is then expected. */
  detaching: Promise<void> | null;
}

export interface TerminalServiceOptions {
  /** Builds the engine; may throw TmuxNotFoundError. Retried until it succeeds. */
  createEngine: () => TerminalEngine | Promise<TerminalEngine>;
  socketName: string;
  batcher?: DataBatcherOptions;
}

/**
 * Owns the terminal engine and maps PTY clients to the renderer
 * (webContents) that attached them. Never kills tmux sessions.
 */
export class TerminalService {
  private engine: TerminalEngine | null = null;
  private enginePending: Promise<TerminalEngine> | null = null;
  private readonly clients = new Map<string, ClientEntry>();

  constructor(private readonly options: TerminalServiceOptions) {}

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  async getSystemInfo(): Promise<SystemInfo> {
    const base = {
      platform: process.platform,
      arch: process.arch,
      versions: {
        electron: process.versions.electron ?? 'unknown',
        node: process.versions.node,
        chrome: process.versions.chrome ?? 'unknown',
      },
      socketName: this.options.socketName,
    };
    try {
      const engine = await this.getEngine();
      const info = await engine.getTmuxInfo();
      return { ...base, tmux: { available: true, path: info.path, version: info.version } };
    } catch (err) {
      if (isTmuxNotFound(err)) {
        return { ...base, tmux: { available: false, reason: err.message || 'tmux was not found' } };
      }
      log.warn('tmux info failed', { error: describeError(err) });
      return { ...base, tmux: { available: false, reason: 'tmux could not be queried' } };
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

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  async createSession(req: CreateSessionRequest): Promise<CreateSessionResult> {
    const cwd = await resolveWorkingDirectory(req.cwd);
    const engine = await this.getEngine();
    const sessionName = await engine.createSession({
      id: randomUUID(),
      cwd,
      cols: req.cols,
      rows: req.rows,
    });
    log.info('session created', { sessionName });
    return { sessionName };
  }

  async attach(owner: ClientOwner, req: AttachRequest): Promise<AttachResult> {
    const engine = await this.getEngine();
    const client = await engine.attach(req.sessionName, { cols: req.cols, rows: req.rows });

    // The owner may have gone away while the PTY was spawning.
    if (owner.isDestroyed()) {
      await client.detach().catch(() => undefined);
      throw new ClientNotFoundError(client.id);
    }

    const entry: ClientEntry = {
      client,
      owner,
      batcher: new DataBatcher(
        (data) => this.emit(owner, EventChannel.TerminalData, { clientId: client.id, data }),
        this.options.batcher ?? DEFAULT_BATCHER_OPTIONS,
      ),
      subscriptions: [],
      detaching: null,
    };
    entry.subscriptions.push(
      client.onData((data) => entry.batcher.push(data)),
      client.onExit((exit) => this.handleClientExit(entry, exit.exitCode, exit.signal)),
    );
    this.clients.set(client.id, entry);

    log.info('client attached', { clientId: client.id, sessionName: client.sessionName });
    this.emit(owner, EventChannel.TerminalAttached, {
      clientId: client.id,
      sessionName: client.sessionName,
    });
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
      try {
        await client.detach();
      } finally {
        this.cleanup(entry);
      }
      log.info('client detached', { clientId: client.id, sessionName: client.sessionName });
      if (opts.notify) {
        this.emit(owner, EventChannel.TerminalDetached, {
          clientId: client.id,
          sessionName: client.sessionName,
        });
      }
    })();
    return entry.detaching;
  }

  private handleClientExit(entry: ClientEntry, exitCode: number, signal: number | null): void {
    // Expected exit caused by our own detach: reported as `detached` instead.
    if (entry.detaching || !this.clients.has(entry.client.id)) return;
    const { client, owner } = entry;
    entry.batcher.dispose({ flush: true });
    this.cleanup(entry);
    log.info('client exited', { clientId: client.id, sessionName: client.sessionName, exitCode });
    this.emit(owner, EventChannel.TerminalExited, {
      clientId: client.id,
      sessionName: client.sessionName,
      exitCode,
      signal,
    });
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
    this.clients.delete(entry.client.id);
  }

  private emit<C extends EventChannelName>(owner: ClientOwner, channel: C, payload: EventPayloads[C]): void {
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

async function resolveWorkingDirectory(cwd: string | undefined): Promise<string> {
  if (cwd === undefined) return homedir();
  try {
    const info = await stat(cwd);
    if (info.isDirectory()) return cwd;
  } catch {
    // Fall through: same error for missing and non-directory paths.
  }
  throw new InvalidRequestError('cwd must be an existing directory');
}

function isTmuxNotFound(err: unknown): err is Error {
  return err instanceof TmuxNotFoundError || (err instanceof Error && err.name === 'TmuxNotFoundError');
}
