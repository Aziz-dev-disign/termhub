import { z } from 'zod';
import type { IpcResult } from './result';

/**
 * Phase 0 IPC contract (prototype terminal).
 *
 * Vocabulary:
 * - tmux session: a persistent tmux session living on the dedicated
 *   `termhub` socket, named `termhub_<id>`. Survives app close.
 * - client: one node-pty process running `tmux attach-session`, i.e. one
 *   visual terminal attached to a tmux session. Detaching/killing a client
 *   NEVER kills the tmux session.
 */

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

/** Renderer -> Main, request/response (ipcRenderer.invoke / ipcMain.handle). */
export const InvokeChannel = {
  SystemGetInfo: 'system:get-info',
  TerminalCreateSession: 'terminal:create-session',
  TerminalListSessions: 'terminal:list-sessions',
  TerminalAttach: 'terminal:attach',
  TerminalDetach: 'terminal:detach',
} as const;

/** Renderer -> Main, fire-and-forget (ipcRenderer.send / ipcMain.on). */
export const SendChannel = {
  TerminalWrite: 'terminal:write',
  TerminalResize: 'terminal:resize',
} as const;

/** Main -> Renderer events (webContents.send / ipcRenderer.on). */
export const EventChannel = {
  TerminalData: 'terminal:data',
  TerminalAttached: 'terminal:attached',
  TerminalDetached: 'terminal:detached',
  TerminalExited: 'terminal:exited',
  TerminalError: 'terminal:error',
} as const;

export type InvokeChannelName = (typeof InvokeChannel)[keyof typeof InvokeChannel];
export type SendChannelName = (typeof SendChannel)[keyof typeof SendChannel];
export type EventChannelName = (typeof EventChannel)[keyof typeof EventChannel];

// ---------------------------------------------------------------------------
// Primitive schemas
// ---------------------------------------------------------------------------

/** Managed tmux session names: `termhub_` + [A-Za-z0-9_-]{1,64}. */
export const TMUX_SESSION_PREFIX = 'termhub_';
export const TMUX_SOCKET_NAME = 'termhub';

export const TmuxSessionNameSchema = z
  .string()
  .regex(/^termhub_[A-Za-z0-9_-]{1,64}$/, 'Not a TermHub-managed tmux session name');

export const ClientIdSchema = z.uuid();

export const TerminalSizeSchema = z.object({
  cols: z.number().int().min(2).max(1000),
  rows: z.number().int().min(1).max(500),
});

/** Max bytes of a single write payload (keystrokes / paste chunk). */
export const MAX_WRITE_LENGTH = 1024 * 1024;

// ---------------------------------------------------------------------------
// Request schemas (validated in Main with Zod)
// ---------------------------------------------------------------------------

export const CreateSessionRequestSchema = TerminalSizeSchema.extend({
  /** Absolute working directory. Defaults to the user's home directory. */
  cwd: z.string().startsWith('/').max(4096).optional(),
});

export const AttachRequestSchema = TerminalSizeSchema.extend({
  sessionName: TmuxSessionNameSchema,
});

export const DetachRequestSchema = z.object({ clientId: ClientIdSchema });

export const WriteRequestSchema = z.object({
  clientId: ClientIdSchema,
  data: z.string().max(MAX_WRITE_LENGTH),
});

export const ResizeRequestSchema = TerminalSizeSchema.extend({ clientId: ClientIdSchema });

export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;
export type AttachRequest = z.infer<typeof AttachRequestSchema>;
export type DetachRequest = z.infer<typeof DetachRequestSchema>;
export type WriteRequest = z.infer<typeof WriteRequestSchema>;
export type ResizeRequest = z.infer<typeof ResizeRequestSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/** State of the local SQLite metadata store (Phase 1). */
export type DatabaseStatus =
  | {
      status: 'ready';
      /** Absolute path of the database file. */
      path: string;
      sqliteVersion: string;
      /** Number of migrations applied (from Drizzle's journal table). */
      appliedMigrations: number;
      /** Tag of the latest applied migration, e.g. "0000_initial". */
      latestMigration: string | null;
    }
  | {
      status: 'error';
      path: string;
      /** User-safe message (no stack, no SQL). */
      message: string;
    };

export interface SystemInfo {
  appVersion: string;
  platform: string;
  arch: string;
  versions: { electron: string; node: string; chrome: string };
  tmux: { available: true; path: string; version: string } | { available: false; reason: string };
  socketName: string;
  database: DatabaseStatus;
}

export interface TmuxSessionInfo {
  name: string;
  /** Epoch milliseconds. */
  createdAt: number;
  attachedClients: number;
  windows: number;
}

export interface CreateSessionResult {
  sessionName: string;
}

export interface AttachResult {
  clientId: string;
  sessionName: string;
}

// ---------------------------------------------------------------------------
// Event payloads (Main -> Renderer)
// ---------------------------------------------------------------------------

export interface TerminalDataEvent {
  clientId: string;
  data: string;
}
export interface TerminalAttachedEvent {
  clientId: string;
  sessionName: string;
}
export interface TerminalDetachedEvent {
  clientId: string;
  sessionName: string;
}
export interface TerminalExitedEvent {
  clientId: string;
  sessionName: string;
  exitCode: number;
  signal: number | null;
}
export interface TerminalErrorEvent {
  clientId: string | null;
  message: string;
}

// ---------------------------------------------------------------------------
// Preload API exposed as `window.termhub` (contextBridge)
// ---------------------------------------------------------------------------

export type Unsubscribe = () => void;

export interface TermHubApi {
  system: {
    getInfo(): Promise<IpcResult<SystemInfo>>;
  };
  terminal: {
    createSession(req: CreateSessionRequest): Promise<IpcResult<CreateSessionResult>>;
    listSessions(): Promise<IpcResult<TmuxSessionInfo[]>>;
    attach(req: AttachRequest): Promise<IpcResult<AttachResult>>;
    detach(req: DetachRequest): Promise<IpcResult<void>>;
    write(req: WriteRequest): void;
    resize(req: ResizeRequest): void;
    onData(listener: (event: TerminalDataEvent) => void): Unsubscribe;
    onAttached(listener: (event: TerminalAttachedEvent) => void): Unsubscribe;
    onDetached(listener: (event: TerminalDetachedEvent) => void): Unsubscribe;
    onExited(listener: (event: TerminalExitedEvent) => void): Unsubscribe;
    onError(listener: (event: TerminalErrorEvent) => void): Unsubscribe;
  };
}
