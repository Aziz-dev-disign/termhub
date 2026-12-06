import { z } from 'zod';
import type { IpcResult } from './result';
import { PROJECT_COLORS, PROJECT_ICONS, type ProjectColor, type ProjectIcon } from './constants';

export { PROJECT_COLORS, PROJECT_ICONS, TMUX_SESSION_PREFIX, TMUX_SOCKET_NAME } from './constants';
export type { ProjectColor, ProjectIcon } from './constants';

/**
 * Phase 0 IPC contract (prototype terminal).
 *
 * Vocabulary:
 * - tmux session: a persistent tmux session living on the dedicated
 *   `termhub` socket, named `termhub_<id>`. Survives app close.
 * - client: one tmux control-mode client (`tmux -C attach-session`), i.e. one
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
  // Phase 3 — terminal engine
  TerminalGetSessionInfo: 'terminal:get-session-info',
  TerminalKillSession: 'terminal:kill-session',
  // Phase 2 — projects & workspace
  ProjectsList: 'projects:list',
  ProjectsPickDirectory: 'projects:pick-directory',
  ProjectsCreate: 'projects:create',
  ProjectsUpdate: 'projects:update',
  ProjectsRelocate: 'projects:relocate',
  ProjectsDelete: 'projects:delete',
  ProjectsListSessions: 'projects:list-sessions',
  WorkspaceGet: 'workspace:get',
  WorkspaceSelectProject: 'workspace:select-project',
} as const;

/** Renderer -> Main, fire-and-forget (ipcRenderer.send / ipcMain.on). */
export const SendChannel = {
  TerminalWrite: 'terminal:write',
  TerminalResize: 'terminal:resize',
  /** Flow control: renderer acknowledges bytes it has finished rendering. */
  TerminalAck: 'terminal:ack',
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

/** Phase 3 — flow control ack (bytes = UTF-16 length of processed `terminal:data` payloads). */
export const AckRequestSchema = z.object({
  clientId: ClientIdSchema,
  bytes: z.number().int().min(1).max(64 * 1024 * 1024),
});

export const SessionInfoRequestSchema = z.object({ sessionName: TmuxSessionNameSchema });

/**
 * Explicit, destructive stop of a managed tmux session (kills its processes).
 * `confirm: true` is mandatory: the renderer must have shown a confirmation.
 */
export const KillSessionRequestSchema = z.object({
  sessionName: TmuxSessionNameSchema,
  confirm: z.literal(true),
});

// ---------------------------------------------------------------------------
// Phase 2 — projects
// ---------------------------------------------------------------------------



export const ProjectIdSchema = z.uuid();
export const ProjectNameSchema = z.string().trim().min(1).max(100);
export const ProjectColorSchema = z.enum(PROJECT_COLORS);
export const ProjectIconSchema = z.enum(PROJECT_ICONS);
/** Absolute path as typed/picked; Main canonicalizes and validates it on disk. */
export const ProjectPathSchema = z.string().startsWith('/').max(4096);

export const CreateProjectRequestSchema = z.object({
  path: ProjectPathSchema,
  /** Defaults to the folder name. */
  name: ProjectNameSchema.optional(),
  color: ProjectColorSchema.optional(),
  icon: ProjectIconSchema.optional(),
});

export const UpdateProjectRequestSchema = z
  .object({
    id: ProjectIdSchema,
    name: ProjectNameSchema.optional(),
    color: ProjectColorSchema.nullable().optional(),
    icon: ProjectIconSchema.nullable().optional(),
    isFavorite: z.boolean().optional(),
  })
  .refine((r) => r.name !== undefined || r.color !== undefined || r.icon !== undefined || r.isFavorite !== undefined, {
    message: 'Nothing to update',
  });

export const RelocateProjectRequestSchema = z.object({ id: ProjectIdSchema, path: ProjectPathSchema });

export const DeleteProjectRequestSchema = z.object({
  id: ProjectIdSchema,
  /**
   * Required when the project still has session metadata. Deletion is ALWAYS
   * refused while live sessions (running/detached) exist, even with confirm.
   * Never deletes the folder on disk and never kills tmux.
   */
  confirmDeleteSessionMetadata: z.boolean().optional(),
});

export const ProjectIdRequestSchema = z.object({ projectId: ProjectIdSchema });
export const SelectProjectRequestSchema = z.object({ projectId: ProjectIdSchema.nullable() });

export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequestSchema>;
export type RelocateProjectRequest = z.infer<typeof RelocateProjectRequestSchema>;
export type DeleteProjectRequest = z.infer<typeof DeleteProjectRequestSchema>;
export type ProjectIdRequest = z.infer<typeof ProjectIdRequestSchema>;
export type SelectProjectRequest = z.infer<typeof SelectProjectRequestSchema>;

export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;
export type AttachRequest = z.infer<typeof AttachRequestSchema>;
export type DetachRequest = z.infer<typeof DetachRequestSchema>;
export type WriteRequest = z.infer<typeof WriteRequestSchema>;
export type ResizeRequest = z.infer<typeof ResizeRequestSchema>;
export type AckRequest = z.infer<typeof AckRequestSchema>;
export type SessionInfoRequest = z.infer<typeof SessionInfoRequestSchema>;
export type KillSessionRequest = z.infer<typeof KillSessionRequestSchema>;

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

/** Live details of a managed tmux session (Phase 3). */
export interface TmuxSessionDetails extends TmuxSessionInfo {
  activityAt: number;
  panePid: number;
  paneCurrentCommand: string;
  paneCurrentPath: string;
  paneDead: boolean;
  width: number;
  height: number;
}

export interface CreateSessionResult {
  sessionName: string;
}

export interface AttachResult {
  clientId: string;
  sessionName: string;
}

/**
 * On-disk state of a project folder, checked by Main at list time.
 * - available: exists, is a directory, readable and traversable.
 * - missing: path does not exist (moved/deleted/unmounted volume).
 * - inaccessible: exists but is not a directory or permission is denied.
 */
export type ProjectAvailability = 'available' | 'missing' | 'inaccessible';

export interface Project {
  id: string;
  name: string;
  path: string;
  color: ProjectColor | null;
  icon: ProjectIcon | null;
  isFavorite: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  availability: ProjectAvailability;
  sessionCount: number;
  liveSessionCount: number;
}

export type SessionStatus = 'running' | 'detached' | 'process_exited' | 'recovery_required' | 'error';
export type AgentType = 'claude-code' | 'codex' | 'shell';

/** Session metadata stored by TermHub (created from Phase 4 on). */
export interface ProjectSession {
  id: string;
  projectId: string;
  name: string;
  agentType: AgentType;
  workingDirectory: string;
  tmuxSessionName: string;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
  lastActiveAt: number | null;
}

export type PickDirectoryResult = { canceled: true } | { canceled: false; path: string };

export interface DeleteProjectResult {
  deletedProjectId: string;
  /** Number of session metadata rows removed (tmux untouched). */
  deletedSessionMetadata: number;
}

export interface WorkspaceSnapshot {
  selectedProjectId: string | null;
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
  /** true: only the client went away (session still alive, can re-attach); false: the session ended. */
  sessionAlive: boolean;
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
  projects: {
    list(): Promise<IpcResult<Project[]>>;
    /** Opens the native macOS folder picker (attached to the calling window). */
    pickDirectory(): Promise<IpcResult<PickDirectoryResult>>;
    create(req: CreateProjectRequest): Promise<IpcResult<Project>>;
    update(req: UpdateProjectRequest): Promise<IpcResult<Project>>;
    relocate(req: RelocateProjectRequest): Promise<IpcResult<Project>>;
    delete(req: DeleteProjectRequest): Promise<IpcResult<DeleteProjectResult>>;
    listSessions(req: ProjectIdRequest): Promise<IpcResult<ProjectSession[]>>;
  };
  workspace: {
    get(): Promise<IpcResult<WorkspaceSnapshot>>;
    selectProject(req: SelectProjectRequest): Promise<IpcResult<WorkspaceSnapshot>>;
  };
  terminal: {
    createSession(req: CreateSessionRequest): Promise<IpcResult<CreateSessionResult>>;
    listSessions(): Promise<IpcResult<TmuxSessionInfo[]>>;
    attach(req: AttachRequest): Promise<IpcResult<AttachResult>>;
    detach(req: DetachRequest): Promise<IpcResult<void>>;
    write(req: WriteRequest): void;
    resize(req: ResizeRequest): void;
    /** Flow control: call after xterm has processed `bytes` of terminal:data for this client. */
    ack(req: AckRequest): void;
    getSessionInfo(req: SessionInfoRequest): Promise<IpcResult<TmuxSessionDetails>>;
    /** Destructive: kills the tmux session and its processes. Requires prior user confirmation. */
    killSession(req: KillSessionRequest): Promise<IpcResult<void>>;
    onData(listener: (event: TerminalDataEvent) => void): Unsubscribe;
    onAttached(listener: (event: TerminalAttachedEvent) => void): Unsubscribe;
    onDetached(listener: (event: TerminalDetachedEvent) => void): Unsubscribe;
    onExited(listener: (event: TerminalExitedEvent) => void): Unsubscribe;
    onError(listener: (event: TerminalErrorEvent) => void): Unsubscribe;
  };
}
