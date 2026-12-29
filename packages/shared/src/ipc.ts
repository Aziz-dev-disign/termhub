import { z } from 'zod';
import type {
  AppearanceState,
  DeleteCustomThemeRequest,
  ExportThemeRequest,
  ExportThemeResult,
  SaveCustomThemeRequest,
  SetGlobalAppearanceRequest,
  SetProjectAppearanceRequest,
  SetSessionAppearanceRequest,
  SetTerminalBehaviorRequest,
} from './appearance';
import type { GeneralState, SetGeneralPreferencesRequest, SetLaunchAtLoginRequest } from './general';
import type { SetUiAppearanceRequest, UiAppearanceState } from './ui-appearance';
import type { SetWorkspacePreferencesRequest, WorkspacePreferences } from './workspace-preferences';
import type { LanguageState, SetLanguageRequest } from './language';
import type { IpcResult } from './result';
import { PROJECT_COLORS, PROJECT_ICONS, type ProjectColor, type ProjectIcon } from './constants';
import type { ChangesDiffRequest, ChangesListing, ChangesListRequest, ChangesRevealRequest, FileDiff } from './changes';
import type {
  SkillContent,
  SkillsEntryRequest,
  SkillsInvalidatedEvent,
  SkillsListing,
  SkillsListRequest,
  SkillsWatchRequest,
} from './skills';
import type { CommandsListing, CommandsListRequest } from './commands';
import type {
  ShellHistoryClearRequest,
  ShellHistoryListing,
  ShellHistoryListRequest,
} from './shell-history';
import type { OpenTerminalPathRequest, OpenTerminalPathResult } from './terminal-paths';
import type { InspectorSnapshot, InspectorSnapshotRequest } from './inspector';

import {
  MAX_PANES_PER_TAB,
  MAX_STARTUP_COMMAND_LENGTH,
  MAX_WORKSPACE_TABS,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  WORKSPACE_LAYOUT_VERSION,
  layoutPanes,
  paneTargetKey,
  type LayoutNode,
  type MenuCommand,
  type PaneTarget,
} from './constants';

// Phase 6: zod-free layout types/helpers live in ./constants (renderer-safe); re-exported here.
export {
  GIT_REFRESH_INTERVAL_MS,
  MAX_GIT_FILES,
  MAX_IPC_PAYLOAD_DEPTH,
  MAX_IPC_PAYLOAD_NODES,
  MAX_PANES_PER_TAB,
  MAX_TERMINAL_CLIENTS_PER_RENDERER,
  MAX_WORKSPACE_TABS,
  MENU_COMMANDS,
  isMenuCommand,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  WORKSPACE_LAYOUT_VERSION,
  layoutPanes,
  paneTargetKey,
} from './constants';
export type { LayoutNode, LayoutPane, LayoutSplit, MenuCommand, PaneTarget } from './constants';

export {
  LIVE_SESSION_STATUSES,
  MAX_STARTUP_COMMAND_LENGTH,
  PROJECT_COLORS,
  PROJECT_ICONS,
  TMUX_SESSION_PREFIX,
  TMUX_SOCKET_NAME,
} from './constants';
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
  // Phase 4: `terminal:create-session` / `terminal:list-sessions` (unlinked
  // prototype sessions) are REMOVED. Sessions are created through `sessions:*`
  // and always belong to a project.
  TerminalAttach: 'terminal:attach',
  TerminalDetach: 'terminal:detach',
  // Phase 3 — terminal engine
  TerminalGetSessionInfo: 'terminal:get-session-info',
  TerminalKillSession: 'terminal:kill-session',
  /** Cmd+click on a file path printed in the terminal: open it (never runs executables). */
  TerminalOpenPath: 'terminal:open-path',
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
  // Phase 4 — session manager
  SessionsList: 'sessions:list',
  SessionsCreate: 'sessions:create',
  SessionsRename: 'sessions:rename',
  SessionsStop: 'sessions:stop',
  SessionsRestart: 'sessions:restart',
  SessionsDelete: 'sessions:delete',
  SessionsAdopt: 'sessions:adopt',
  WorkspaceSelectSession: 'workspace:select-session',
  // Phase 5 — agents
  AgentsList: 'agents:list',
  AgentsOpenDocs: 'agents:open-docs',
  // Phase 6 — workspace layout
  WorkspaceSaveLayout: 'workspace:save-layout',
  /**
   * Phase 6: native paste into the calling window's focused element
   * (`webContents.paste()`). Clipboard content never crosses IPC and no
   * clipboard permission is granted to the page.
   */
  EditPaste: 'edit:paste',
  // Phase 7 — Git (read-only)
  GitStatus: 'git:status',
  // Agent Intelligence phase 1 — File Changes Explorer (READ-ONLY)
  ChangesList: 'changes:list',
  ChangesDiff: 'changes:diff',
  ChangesReveal: 'changes:reveal',
  // Agent Intelligence phase 2 — Skills Explorer (READ-ONLY)
  SkillsList: 'skills:list',
  SkillsRead: 'skills:read',
  SkillsReveal: 'skills:reveal',
  SkillsWatch: 'skills:watch',
  // Agent Intelligence phase 3 — Agent Command Center (READ-ONLY: no execution channel)
  CommandsList: 'commands:list',
  InspectorSnapshot: 'inspector:snapshot',
  // Shell command history (per shell session, recorded by a zsh hook; read-only listing + clear)
  ShellHistoryList: 'shell-history:list',
  ShellHistoryClear: 'shell-history:clear',
  // Phase 11 — best-effort Claude Code context usage (accepted-risk feature)
  AgentsClaudeUsage: 'agents:claude-usage',
  // Phase 12 — Terminal Art (background ASCII art, v1 reduced scope)
  TerminalArtGetPreferences: 'terminal-art:get-preferences',
  TerminalArtSetPreferences: 'terminal-art:set-preferences',
  TerminalArtListImages: 'terminal-art:list-images',
  TerminalArtImportImage: 'terminal-art:import-image',
  TerminalArtDeleteImage: 'terminal-art:delete-image',
  TerminalArtGetRendered: 'terminal-art:get-rendered',
  // Phase 8 — restoration
  SystemRecoverDatabase: 'system:recover-database',
  RecordsListUnreadable: 'records:list-unreadable',
  RecordsDeleteUnreadable: 'records:delete-unreadable',
  // Phase 10 — packaged app onboarding
  SystemRecheckTmux: 'system:recheck-tmux',
  /** Windows: snapshot of the guided WSL/Ubuntu/tmux installation. */
  SystemGetWslInstall: 'system:get-wsl-install',
  /** Windows: starts the installation (explicit confirmation required). */
  SystemInstallWsl: 'system:install-wsl',
  /** Windows: the WSL distributions and the one TermHub uses. */
  SystemGetWslDistros: 'system:get-wsl-distros',
  /** Windows: chooses the distribution (applied at the next launch). */
  SystemSetWslDistro: 'system:set-wsl-distro',
  SystemGetImportCandidate: 'system:get-import-candidate',
  SystemImportDevData: 'system:import-dev-data',
  // Post-MVP — "new version available" notice
  UpdatesGetStatus: 'updates:get-status',
  UpdatesCheckNow: 'updates:check-now',
  UpdatesSetEnabled: 'updates:set-enabled',
  // Settings lot 2 — terminal appearance and behavior
  AppearanceGetState: 'appearance:get-state',
  AppearanceSetGlobal: 'appearance:set-global',
  AppearanceSetBehavior: 'appearance:set-behavior',
  AppearanceSetProject: 'appearance:set-project',
  AppearanceSetSession: 'appearance:set-session',
  AppearanceSaveTheme: 'appearance:save-theme',
  AppearanceDeleteTheme: 'appearance:delete-theme',
  AppearanceExportTheme: 'appearance:export-theme',
  // Settings lot 3 — General
  GeneralGetState: 'general:get-state',
  GeneralSetPreferences: 'general:set-preferences',
  GeneralSetLaunchAtLogin: 'general:set-launch-at-login',
  /** Opens System Settings > General > Login Items (fixed URL, no argument). */
  GeneralOpenLoginItemsSettings: 'general:open-login-items-settings',
  // Settings lot 4 — application appearance
  UiAppearanceGetState: 'ui-appearance:get-state',
  UiAppearanceSet: 'ui-appearance:set',
  // Settings lot 5 — workspace & sessions, agents
  WorkspacePreferencesGet: 'workspace-preferences:get',
  WorkspacePreferencesSet: 'workspace-preferences:set',
  // Settings lot 6 — language
  LanguageGetState: 'language:get-state',
  LanguageSet: 'language:set',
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
  /** Phase 4: session metadata or reconciled status changed; the renderer re-lists. */
  SessionsChanged: 'sessions:changed',
  /** Phase 6: a native menu item was chosen (payload: MenuCommandEvent). */
  MenuCommand: 'menu:command',
  /** Post-MVP: the update check status changed (payload: UpdateStatus). */
  UpdatesChanged: 'updates:changed',
  /** Windows: the guided installation progressed (payload: WslInstallStatus). */
  WslInstallChanged: 'system:wsl-install-changed',
  /** Settings lot 2: appearance state changed (payload: AppearanceState), sent to every window. */
  AppearanceChanged: 'appearance:changed',
  /** Settings lot 3: General state changed (payload: GeneralState), sent to every window. */
  GeneralChanged: 'general:changed',
  /**
   * Settings lot 4: application appearance changed, or macOS switched between
   * light and dark while `theme` is 'system' (payload: UiAppearanceState).
   */
  UiAppearanceChanged: 'ui-appearance:changed',
  /** Settings lot 5: workspace / agent preferences changed (payload: WorkspacePreferences). */
  WorkspacePreferencesChanged: 'workspace-preferences:changed',
  /** Settings lot 6: language preference or resolved language changed (payload: LanguageState). */
  LanguageChanged: 'language:changed',
  /** Agent Intelligence phase 2: a watched skill location changed (payload: SkillsInvalidatedEvent); the Skills view re-lists. */
  SkillsInvalidated: 'skills:invalidated',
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

/**
 * Phase 9: every request object schema is STRICT (unknown keys are rejected
 * with VALIDATION_ERROR instead of being silently stripped), so renderer bugs
 * and unexpected fields surface. Note: `.extend()` results are re-`.strict()`ed.
 */
export const TerminalSizeSchema = z
  .object({
    cols: z.number().int().min(2).max(1000),
    rows: z.number().int().min(1).max(500),
  })
  .strict();

/** Max bytes of a single write payload (keystrokes / paste chunk). */
export const MAX_WRITE_LENGTH = 1024 * 1024;

// ---------------------------------------------------------------------------
// Request schemas (validated in Main with Zod)
// ---------------------------------------------------------------------------

export const AttachRequestSchema = TerminalSizeSchema.extend({
  sessionName: TmuxSessionNameSchema,
}).strict();

export const DetachRequestSchema = z.object({ clientId: ClientIdSchema }).strict();

export const WriteRequestSchema = z
  .object({
    clientId: ClientIdSchema,
    data: z.string().max(MAX_WRITE_LENGTH),
  })
  .strict();

export const ResizeRequestSchema = TerminalSizeSchema.extend({ clientId: ClientIdSchema }).strict();

/** Phase 3 — flow control ack (bytes = UTF-16 length of processed `terminal:data` payloads). */
export const AckRequestSchema = z
  .object({
    clientId: ClientIdSchema,
    bytes: z.number().int().min(1).max(64 * 1024 * 1024),
  })
  .strict();

export const SessionInfoRequestSchema = z.object({ sessionName: TmuxSessionNameSchema }).strict();

/**
 * Explicit, destructive stop of a managed tmux session (kills its processes).
 * `confirm: true` is mandatory: the renderer must have shown a confirmation.
 */
export const KillSessionRequestSchema = z
  .object({
    sessionName: TmuxSessionNameSchema,
    confirm: z.literal(true),
  })
  .strict();

// ---------------------------------------------------------------------------
// Phase 2 — projects
// ---------------------------------------------------------------------------



export const ProjectIdSchema = z.uuid();
export const ProjectNameSchema = z.string().trim().min(1).max(100);
export const ProjectColorSchema = z.enum(PROJECT_COLORS);
export const ProjectIconSchema = z.enum(PROJECT_ICONS);
/** Absolute path as typed/picked; Main canonicalizes and validates it on disk. */
export const ProjectPathSchema = z.string().startsWith('/').max(4096);

export const CreateProjectRequestSchema = z
  .object({
    path: ProjectPathSchema,
    /** Defaults to the folder name. */
    name: ProjectNameSchema.optional(),
    color: ProjectColorSchema.optional(),
    icon: ProjectIconSchema.optional(),
  })
  .strict();

export const UpdateProjectRequestSchema = z
  .object({
    id: ProjectIdSchema,
    name: ProjectNameSchema.optional(),
    color: ProjectColorSchema.nullable().optional(),
    icon: ProjectIconSchema.nullable().optional(),
    isFavorite: z.boolean().optional(),
  })
  .strict()
  .refine((r) => r.name !== undefined || r.color !== undefined || r.icon !== undefined || r.isFavorite !== undefined, {
    message: 'Nothing to update',
  });

export const RelocateProjectRequestSchema = z.object({ id: ProjectIdSchema, path: ProjectPathSchema }).strict();

/**
 * Removes a project's METADATA (destructive, explicit). Phase 9: `confirm: true`
 * (literal) is mandatory, like every other destructive channel: the renderer
 * must have shown a confirmation. Never deletes the folder on disk and never
 * kills tmux.
 */
export const DeleteProjectRequestSchema = z
  .object({
    id: ProjectIdSchema,
    confirm: z.literal(true),
    /**
     * Second, stronger confirmation, required when the project still has
     * session metadata. Deletion is ALWAYS refused while live sessions
     * (running/detached) exist, even with confirm.
     */
    confirmDeleteSessionMetadata: z.boolean().optional(),
  })
  .strict();

export const ProjectIdRequestSchema = z.object({ projectId: ProjectIdSchema }).strict();
/** Phase 4: optional folder the native picker opens in (e.g. the project folder). */
export const PickDirectoryRequestSchema = z.object({ defaultPath: ProjectPathSchema.optional() }).strict().optional();
export const SelectProjectRequestSchema = z.object({ projectId: ProjectIdSchema.nullable() }).strict();

export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequestSchema>;
export type RelocateProjectRequest = z.infer<typeof RelocateProjectRequestSchema>;
export type DeleteProjectRequest = z.infer<typeof DeleteProjectRequestSchema>;
export type ProjectIdRequest = z.infer<typeof ProjectIdRequestSchema>;
export type SelectProjectRequest = z.infer<typeof SelectProjectRequestSchema>;

export type AttachRequest = z.infer<typeof AttachRequestSchema>;
export type DetachRequest = z.infer<typeof DetachRequestSchema>;
export type WriteRequest = z.infer<typeof WriteRequestSchema>;
export type ResizeRequest = z.infer<typeof ResizeRequestSchema>;
export type AckRequest = z.infer<typeof AckRequestSchema>;
export type SessionInfoRequest = z.infer<typeof SessionInfoRequestSchema>;
export type KillSessionRequest = z.infer<typeof KillSessionRequestSchema>;
export type PickDirectoryRequest = z.infer<typeof PickDirectoryRequestSchema>;

// ---------------------------------------------------------------------------
// Phase 4 — session manager
// ---------------------------------------------------------------------------
//
// Three distinct identities (CLAUDE.md §5): the TermHub session id (uuid,
// `sessions.id`), the tmux session name (`termhub_<another uuid>`, never
// derived from the TermHub id) and, from Phase 5, the agent conversation id.

export const SessionIdSchema = z.uuid();
export const SessionNameSchema = z.string().trim().min(1).max(100);

/**
 * A startup command is ONE command line typed into the user's login shell
 * once, as if the user typed it (`send-keys -l`). TermHub never builds a shell
 * string around it. No control characters (no newline, no escape).
 */
export const StartupCommandSchema = z
  .string()
  // Checked BEFORE trimming: a trailing "\r" / "\n" must be rejected, not trimmed away.
  // eslint-disable-next-line no-control-regex
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), { message: 'Control characters are not allowed' })
  .trim()
  .min(1)
  .max(MAX_STARTUP_COMMAND_LENGTH);

export const SessionStartupSchema = z.discriminatedUnion('mode', [
  /** Login shell only. */
  z.object({ mode: z.literal('shell') }).strict(),
  /** Login shell, then the command is typed once. */
  z.object({ mode: z.literal('command'), command: StartupCommandSchema }).strict(),
]);

export const AgentTypeSchema = z.enum(['claude-code', 'codex', 'shell']);

/**
 * Phase 5. External conversation id typed/pasted by the user for "resume by
 * id": a UUID or an agent session name. Never interpreted by a shell (it is
 * quoted as one argument), but restricted to a safe charset anyway.
 */
export const ExternalSessionIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Letters, digits, ".", "_" and "-" only');

/**
 * Phase 5. How an agent session starts (agentType 'claude-code' | 'codex').
 * - new: a new conversation (Claude: TermHub assigns `--session-id <uuid>`).
 * - continue-last: the agent's own "most recent conversation in this directory"
 *   (Claude `--continue`, Codex `resume --last`).
 * - resume: a conversation id known to the user (Claude `--resume <id>`,
 *   Codex `resume <id>`).
 * - picker: the agent's interactive conversation picker (Claude `--resume`,
 *   Codex `resume`).
 * The agent command line is typed once into the login shell (user decision);
 * when the agent exits the user is back in the shell.
 */
export const AgentLaunchSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('new') }).strict(),
  z.object({ mode: z.literal('continue-last') }).strict(),
  z.object({ mode: z.literal('resume'), externalSessionId: ExternalSessionIdSchema }).strict(),
  z.object({ mode: z.literal('picker') }).strict(),
]);

export const CreateTermHubSessionRequestSchema = TerminalSizeSchema.extend({
  projectId: ProjectIdSchema,
  /** Defaults to "Shell N" (first free N within the project). */
  name: SessionNameSchema.optional(),
  agentType: AgentTypeSchema,
  /** Absolute existing directory. Defaults to the project folder. Main canonicalizes it. */
  workingDirectory: ProjectPathSchema.optional(),
  /** Shell sessions: shell only or a startup command. Agent sessions: must be `{mode:'shell'}`. */
  startup: SessionStartupSchema,
  /** Required for agent sessions, forbidden for shell sessions. */
  agentLaunch: AgentLaunchSchema.optional(),
})
  .strict()
  .superRefine((req, ctx) => {
  if (req.agentType === 'shell') {
    if (req.agentLaunch) ctx.addIssue({ code: 'custom', path: ['agentLaunch'], message: 'Not allowed for a shell session' });
  } else {
    if (!req.agentLaunch) ctx.addIssue({ code: 'custom', path: ['agentLaunch'], message: 'Required for an agent session' });
    if (req.startup.mode !== 'shell') {
      ctx.addIssue({ code: 'custom', path: ['startup'], message: 'Agent sessions have no startup command' });
    }
  }
});

export const RenameSessionRequestSchema = z.object({ id: SessionIdSchema, name: SessionNameSchema }).strict();

/** Destructive: kills the session's tmux session and its processes. Metadata is kept. */
export const StopSessionRequestSchema = z.object({ id: SessionIdSchema, confirm: z.literal(true) }).strict();

/**
 * Explicit relaunch of a non-live session (process_exited / recovery_required
 * / error) in a NEW tmux session. Never automatic. The startup command is
 * typed again only when `runStartupCommand` is true (UI default: false).
 * Refused with SESSION_IS_LIVE when the tmux session still exists.
 */
export const RestartSessionRequestSchema = TerminalSizeSchema.extend({
  id: SessionIdSchema,
  /** Shell sessions only (ignored for agent sessions). */
  runStartupCommand: z.boolean(),
  /**
   * Phase 5, agent sessions only (ignored for shell sessions; default 'none'):
   * - resume: resume the recorded conversation (`externalSessionId`), else
   *   AGENT_RESUME_UNSUPPORTED (use continue-last).
   * - continue-last / picker / new: as AgentLaunch.
   * - none: login shell only, the agent is not started.
   */
  agentAction: z.enum(['resume', 'continue-last', 'picker', 'new', 'none']).optional(),
}).strict();

// ---------------------------------------------------------------------------
// Phase 5 — agents
// ---------------------------------------------------------------------------

/** `agents:list`; `refresh: true` re-runs detection instead of using the cache. */
export const ListAgentsRequestSchema = z.object({ refresh: z.boolean().optional() }).strict().optional();
/** Opens the agent's OFFICIAL install documentation (URL fixed in Main, never from the renderer). */
export const OpenAgentDocsRequestSchema = z.object({ agentType: AgentTypeSchema }).strict();

/**
 * Deletes the session METADATA only. Refused with SESSION_IS_LIVE while the
 * tmux session exists (stop it first): never silent, never kills anything.
 */
export const DeleteSessionRequestSchema = z.object({ id: SessionIdSchema, confirm: z.literal(true) }).strict();

/** Links an unlinked managed tmux session (no record) to a project. Never restarts it. */
export const AdoptSessionRequestSchema = z
  .object({
    sessionName: TmuxSessionNameSchema,
    projectId: ProjectIdSchema,
    name: SessionNameSchema,
  })
  .strict();

export const SelectSessionRequestSchema = z.object({ sessionId: SessionIdSchema.nullable() }).strict();

export type SessionStartup = z.infer<typeof SessionStartupSchema>;
export type CreateTermHubSessionRequest = z.infer<typeof CreateTermHubSessionRequestSchema>;
export type RenameSessionRequest = z.infer<typeof RenameSessionRequestSchema>;
export type StopSessionRequest = z.infer<typeof StopSessionRequestSchema>;
export type RestartSessionRequest = z.infer<typeof RestartSessionRequestSchema>;
export type DeleteSessionRequest = z.infer<typeof DeleteSessionRequestSchema>;
export type AdoptSessionRequest = z.infer<typeof AdoptSessionRequestSchema>;
export type SelectSessionRequest = z.infer<typeof SelectSessionRequestSchema>;

// ---------------------------------------------------------------------------
// Phase 6 — workspace layout (tabs, split panes)
// ---------------------------------------------------------------------------

/** Renderer-generated ids for tabs and panes (e.g. crypto.randomUUID()). */
export const LayoutIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid layout id');

/**
 * What a pane shows. A pane always refers to an EXISTING session (or is empty
 * while the user picks one): opening a pane never creates or starts anything.
 * - session:  a TermHub session (by id).
 * - unlinked: a managed tmux session without record (by tmux name).
 * - empty:    nothing chosen yet / its session was deleted.
 */
export const PaneTargetSchema: z.ZodType<PaneTarget> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), sessionId: SessionIdSchema }).strict(),
  z.object({ kind: z.literal('unlinked'), tmuxName: TmuxSessionNameSchema }).strict(),
  z.object({ kind: z.literal('empty') }).strict(),
]);

export const LayoutNodeSchema: z.ZodType<LayoutNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('pane'), paneId: LayoutIdSchema, target: PaneTargetSchema }).strict(),
    z
      .object({
        type: z.literal('split'),
        direction: z.enum(['row', 'column']),
        ratio: z.number().finite().min(SPLIT_RATIO_MIN).max(SPLIT_RATIO_MAX),
        first: LayoutNodeSchema,
        second: LayoutNodeSchema,
      })
      .strict(),
  ]),
);

export const WorkspaceTabSchema = z
  .object({
    id: LayoutIdSchema,
    root: LayoutNodeSchema,
    activePaneId: LayoutIdSchema,
  })
  .strict();
export type WorkspaceTab = z.infer<typeof WorkspaceTabSchema>;


/**
 * Persisted workspace layout. Invariants (enforced here, so Main never stores
 * an invalid layout):
 * - at most MAX_WORKSPACE_TABS tabs, MAX_PANES_PER_TAB panes per tab;
 * - tab ids and pane ids unique across the workspace;
 * - each tab's activePaneId is one of its panes;
 * - activeTabId is null iff there are no tabs, else one of the tab ids;
 * - a session (or unlinked tmux session) appears in at most ONE pane.
 */
export const WorkspaceLayoutSchema = z
  .object({
    version: z.literal(WORKSPACE_LAYOUT_VERSION),
    tabs: z.array(WorkspaceTabSchema).max(MAX_WORKSPACE_TABS),
    activeTabId: LayoutIdSchema.nullable(),
  })
  .strict()
  .superRefine((layout, ctx) => {
    const ids = new Set<string>();
    const targets = new Set<string>();
    const issue = (message: string): void => ctx.addIssue({ code: 'custom', message });
    for (const tab of layout.tabs) {
      if (ids.has(tab.id)) issue(`Duplicate id ${tab.id}`);
      ids.add(tab.id);
      const panes = layoutPanes(tab.root);
      if (panes.length > MAX_PANES_PER_TAB) issue(`Too many panes in tab ${tab.id}`);
      if (!panes.some((p) => p.paneId === tab.activePaneId)) issue(`activePaneId of tab ${tab.id} is not one of its panes`);
      for (const pane of panes) {
        if (ids.has(pane.paneId)) issue(`Duplicate id ${pane.paneId}`);
        ids.add(pane.paneId);
        const key = paneTargetKey(pane.target);
        if (key !== null) {
          if (targets.has(key)) issue('A session is shown in more than one pane');
          targets.add(key);
        }
      }
    }
    if (layout.tabs.length === 0 ? layout.activeTabId !== null : !layout.tabs.some((t) => t.id === layout.activeTabId)) {
      issue('activeTabId must be null without tabs, else one of the tab ids');
    }
  });
export type WorkspaceLayout = z.infer<typeof WorkspaceLayoutSchema>;

export const SaveWorkspaceLayoutRequestSchema = z.object({ layout: WorkspaceLayoutSchema }).strict();
export type SaveWorkspaceLayoutRequest = z.infer<typeof SaveWorkspaceLayoutRequestSchema>;

// ---------------------------------------------------------------------------
// Phase 8 — database recovery (explicit, confirmed, never deletes)
// ---------------------------------------------------------------------------

/**
 * Sets the unreadable database file aside (renamed with its -wal/-shm to
 * `<name>.corrupt-<timestamp>`, NEVER deleted) and creates a new empty one.
 * Refused unless the current status is `error` with `recoverable: true`.
 * tmux sessions are untouched (they reappear as unlinked and can be adopted).
 */
export const RecoverDatabaseRequestSchema = z.object({ confirm: z.literal(true) }).strict();
export type RecoverDatabaseRequest = z.infer<typeof RecoverDatabaseRequestSchema>;
export interface RecoverDatabaseResult {
  /** Absolute path of the set-aside file. */
  backupPath: string;
  database: DatabaseStatus;
}

// ---------------------------------------------------------------------------
// Post-MVP — "new version available" notice (no auto-update: TermHub only
// tells the user; updating stays `brew upgrade --cask termhub` or the DMG)
// ---------------------------------------------------------------------------

/**
 * Update check status. Main asks ONLY the GitHub "latest release" endpoint of
 * the TermHub repository (no data sent besides a generic User-Agent), at
 * startup then every 24 h, only in the packaged app and only when enabled
 * (preference, default ON, switchable in Settings).
 * - disabled: the user turned checks off.
 * - unsupported: development build (no check; enabled flag still stored).
 * - idle: enabled, not checked yet in this run.
 * - checking / up-to-date / available / error (errorCode: stable code, never a raw message with URLs or tokens).
 */
export type UpdateState = 'disabled' | 'unsupported' | 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';
export interface UpdateRelease {
  /** Semver without a leading 'v' (e.g. "0.1.2"). */
  version: string;
  /** Release page (always https://github.com/<owner>/<repo>/releases/...; validated in Main). */
  url: string;
  /** ISO timestamp, when GitHub gives one. */
  publishedAt: string | null;
}
export interface UpdateStatus {
  enabled: boolean;
  state: UpdateState;
  currentVersion: string;
  /** Set when state is 'available' (newer than currentVersion). */
  latest: UpdateRelease | null;
  /** ISO timestamp of the last finished check, if any. */
  checkedAt: string | null;
  errorCode: string | null;
  /** Command shown to the user to update (copy only, never run by TermHub). */
  /** Copyable upgrade command (Homebrew on macOS); null where no command exists (Windows, Linux): the release page is the way. */
  upgradeCommand: string | null;
}
export const SetUpdatesEnabledRequestSchema = z.object({ enabled: z.boolean() }).strict();
export type SetUpdatesEnabledRequest = z.infer<typeof SetUpdatesEnabledRequestSchema>;

// ---------------------------------------------------------------------------
// Phase 10 — packaged app onboarding (tmux prerequisite, import of dev data)
// ---------------------------------------------------------------------------

/**
 * Data of a development build that the installed app can import once.
 * The source location is decided by Main only (never sent by the renderer).
 * Offered only when this app's own database is ready and EMPTY (no project,
 * no session) and a readable source database exists.
 */
export type ImportCandidate =
  | { available: false }
  | { available: true; projects: number; sessions: number };

/**
 * Copies the development database into this app's (empty) database: a
 * consistent snapshot (SQLite backup), the source is NEVER modified nor
 * moved. Then reconciliation runs: tmux sessions recorded there re-attach.
 * Refused with IMPORT_NOT_AVAILABLE when the candidate is not available.
 */
export const ImportDevDataRequestSchema = z.object({ confirm: z.literal(true) }).strict();
export type ImportDevDataRequest = z.infer<typeof ImportDevDataRequestSchema>;
export interface ImportDevDataResult {
  imported: { projects: number; sessions: number };
  database: DatabaseStatus;
}

// ---------------------------------------------------------------------------
// Phase 8 (review fix) — unreadable records: listed, explicitly deletable
// ---------------------------------------------------------------------------

export const UNREADABLE_RECORD_TABLES = ['sessions', 'projects'] as const;
export type UnreadableRecordTable = (typeof UNREADABLE_RECORD_TABLES)[number];

/**
 * A row that cannot be read (hidden from every listing) but still occupies
 * its unique key. Only identifying values are exposed, and only when they are
 * plain non-empty strings (else null); never other column contents.
 */
export interface UnreadableRecord {
  table: UnreadableRecordTable;
  /** Primary key (text). */
  id: string;
  /** sessions: the tmux session name it holds (blocks adopting that tmux session). */
  tmuxSessionName: string | null;
  /** projects: the folder path it holds (blocks adding that folder); sessions: working directory. */
  path: string | null;
  /** sessions: owning project id, when readable. */
  projectId: string | null;
  /**
   * projects only: number of session rows (readable or not) still referencing
   * it. Deletion is refused while > 0 (delete those sessions first).
   */
  referencingSessions: number;
}

/**
 * Deletes ONE unreadable row's metadata (explicit, confirmed). Refused with
 * RECORD_NOT_UNREADABLE if the row is readable now (use the normal delete) or
 * gone, and PROJECT_HAS_SESSIONS for a project still referenced. Never touches
 * tmux (a live tmux session it named becomes adoptable) nor the filesystem.
 * Session deletion cascades to its events / agent conversation rows.
 */
export const DeleteUnreadableRecordRequestSchema = z
  .object({
    table: z.enum(UNREADABLE_RECORD_TABLES),
    id: z.string().min(1).max(256),
    confirm: z.literal(true),
  })
  .strict();
export type DeleteUnreadableRecordRequest = z.infer<typeof DeleteUnreadableRecordRequestSchema>;

export interface MenuCommandEvent {
  command: MenuCommand;
}

// ---------------------------------------------------------------------------
// Phase 7 — Git status (READ-ONLY)
// ---------------------------------------------------------------------------

/**
 * Which directory to inspect. The renderer never sends a path: Main resolves
 * the directory from a known project (its path) or a known TermHub session
 * (its working directory). Exactly one of the two.
 */
export const GitStatusRequestSchema = z
  .object({
    projectId: ProjectIdSchema.optional(),
    sessionId: SessionIdSchema.optional(),
    /** Bypass Main's short-lived cache (explicit "Refresh"). */
    force: z.boolean().optional(),
  })
  .strict()
  .refine((r) => (r.projectId === undefined) !== (r.sessionId === undefined), {
    message: 'Exactly one of projectId or sessionId is required',
  });
export type GitStatusRequest = z.infer<typeof GitStatusRequestSchema>;

/**
 * One changed path (porcelain v2). Paths are relative to the repository root,
 * as reported by Git (never interpreted as shell input).
 * - kind: the most significant change (unmerged > renamed/copied > added >
 *   deleted > type-changed > modified); untracked files have kind 'untracked'.
 * - staged / unstaged: index vs HEAD, worktree vs index.
 */
export interface GitFileChange {
  path: string;
  /** Source path of a rename/copy, else null. */
  originalPath: string | null;
  kind: 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'type-changed' | 'unmerged' | 'untracked';
  staged: boolean;
  unstaged: boolean;
}

export interface GitCounts {
  /** Tracked files with any change (staged and/or unstaged, incl. conflicts). */
  changed: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
}

/**
 * Sync with the upstream, from LOCAL refs only: TermHub never fetches, so the
 * numbers are as of the user's last fetch/pull.
 * - none:     the branch has no upstream configured (or HEAD is detached).
 * - gone:     the upstream is configured but its ref no longer exists locally.
 * - tracking: ahead/behind are known.
 */
export type GitSync =
  | { state: 'none' }
  | { state: 'gone'; upstream: string }
  | { state: 'tracking'; upstream: string; ahead: number; behind: number };

export interface GitRepositoryStatus {
  state: 'repository';
  /** Directory that was inspected (project path or session working directory). */
  directory: string;
  /** Repository top-level (`git rev-parse --show-toplevel`). */
  root: string;
  /** Current branch, null when HEAD is detached. */
  branch: string | null;
  /** Abbreviated HEAD commit (null before the first commit). */
  headOid: string | null;
  detached: boolean;
  /** No commit yet. */
  initial: boolean;
  /** Main branch if detectable (origin/HEAD target, else a local main/master), else null. */
  mainBranch: string | null;
  sync: GitSync;
  /** No tracked change and no untracked file. */
  clean: boolean;
  counts: GitCounts;
  /** At most MAX_GIT_FILES entries (counts are always complete). */
  files: GitFileChange[];
  filesTruncated: boolean;
  /** Epoch ms when Git was run. */
  checkedAt: number;
}

/**
 * - unavailable:    git is not installed / not runnable (reason is human readable).
 * - not-repository: the directory is not inside a Git work tree.
 * - missing:        the directory no longer exists.
 * - error:          git failed or timed out (reason without file contents).
 */
export type GitStatus =
  | GitRepositoryStatus
  | { state: 'not-repository'; directory: string; checkedAt: number }
  | { state: 'missing'; directory: string; checkedAt: number }
  | { state: 'unavailable'; reason: string; checkedAt: number }
  | { state: 'error'; directory: string; reason: string; checkedAt: number };
export type AgentLaunch = z.infer<typeof AgentLaunchSchema>;
export type ListAgentsRequest = z.infer<typeof ListAgentsRequestSchema>;
export type OpenAgentDocsRequest = z.infer<typeof OpenAgentDocsRequestSchema>;

// ---------------------------------------------------------------------------
// Phase 11 — Claude Code context usage (READ-ONLY, best effort)
//
// Accepted-risk feature (user request 2026-12-08): reads Claude Code's own
// transcript file to estimate how much of the context window the session's
// last turn used. That file's format is internal and undocumented; it may
// change at any Claude Code update, in which case this degrades to
// `available: false`, never to a wrong number presented as trustworthy.
// Never a path from the renderer: Main resolves the TermHub session's
// working directory and external session id itself.
// ---------------------------------------------------------------------------

export const ClaudeUsageRequestSchema = z.object({ sessionId: SessionIdSchema }).strict();
export type ClaudeUsageRequest = z.infer<typeof ClaudeUsageRequestSchema>;

/**
 * - not-claude-code: the session's agent is not Claude Code.
 * - no-external-session: no (valid) external conversation id is recorded yet.
 * - not-found: no transcript file exists for that id (e.g. not started yet).
 * - error: the transcript could not be read for another reason.
 */
export type ClaudeUsageStatus =
  | { available: true; usedTokens: number; contextWindow: number; percent: number; checkedAt: number }
  | {
      available: false;
      reason: 'not-claude-code' | 'no-external-session' | 'not-found' | 'error';
      checkedAt: number;
    };

// ---------------------------------------------------------------------------
// Phase 12 — Terminal Art (background ASCII art), v1 reduced scope
//
// ASCII Classic only, "discreet background" placement only, global
// preferences only (no per-project override yet). Never injected into the
// tmux/xterm.js data stream: a separate visual layer, rendered Main-side
// from an image the user imported (or a bundled default), hidden by the
// Renderer as soon as the session becomes active.
// ---------------------------------------------------------------------------

export const SUPPORTED_TERMINAL_ART_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'] as const;
export type TerminalArtImageExtension = (typeof SUPPORTED_TERMINAL_ART_EXTENSIONS)[number];

/** A default gallery id or an imported image's generated id; never a path or filename. */
export const TerminalArtImageIdSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/, 'Not a valid Terminal Art image id');

export const TerminalArtPreferencesSchema = z
  .object({
    enabled: z.boolean(),
    imageId: TerminalArtImageIdSchema.nullable(),
  })
  .strict();
export type TerminalArtPreferences = z.infer<typeof TerminalArtPreferencesSchema>;

export const DEFAULT_TERMINAL_ART_PREFERENCES: TerminalArtPreferences = { enabled: false, imageId: null };

/** Base64-encoded bytes, bounded well under the IPC payload limits (raw image <= ~8 MiB). */
const MAX_TERMINAL_ART_IMAGE_BASE64_LENGTH = 11_000_000;

export const ImportTerminalArtImageRequestSchema = z
  .object({
    data: z.string().min(1).max(MAX_TERMINAL_ART_IMAGE_BASE64_LENGTH),
    extension: z.enum(SUPPORTED_TERMINAL_ART_EXTENSIONS),
  })
  .strict();
export type ImportTerminalArtImageRequest = z.infer<typeof ImportTerminalArtImageRequestSchema>;

export const DeleteTerminalArtImageRequestSchema = z.object({ imageId: TerminalArtImageIdSchema }).strict();
export type DeleteTerminalArtImageRequest = z.infer<typeof DeleteTerminalArtImageRequestSchema>;

/** Rendering is a square-ish character grid; the Renderer asks for the size it can currently display. */
export const GetRenderedTerminalArtRequestSchema = z
  .object({
    columns: z.number().int().min(20).max(240),
  })
  .strict();
export type GetRenderedTerminalArtRequest = z.infer<typeof GetRenderedTerminalArtRequestSchema>;

/** One imported image kept for the gallery (never the raw bytes: those stay in Main's own storage). */
export interface TerminalArtImageInfo {
  id: string;
  /** Epoch ms. */
  importedAt: number;
}

export type TerminalArtRendered =
  | { available: true; lines: string[] }
  | { available: false; reason: 'disabled' | 'no-image' | 'error' };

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
      /**
       * Phase 8: true when the file exists but is not a readable/valid SQLite
       * database (open, integrity check or migration failed on its content):
       * `system.recoverDatabase` may then set it aside and start a new one.
       * false for causes a new file would not fix (permissions, missing
       * migrations, disk) — nothing is offered.
       */
      recoverable: boolean;
    };

/**
 * Windows: what is missing for the WSL engine and the commands the user can
 * run themselves (TermHub never installs anything). Built by Main, so the
 * Renderer holds no Windows/WSL logic.
 */
export interface SetupGuide {
  problem: 'wsl-missing' | 'no-distro' | 'distro-not-found' | 'distro-unavailable' | 'tmux-missing';
  /** Distribution concerned, null when none was identified. */
  distro: string | null;
  /** Commands to copy into a Windows terminal, in order. */
  commands: string[];
  /** True when TermHub can do it for the user (after an explicit confirmation). */
  installable: boolean;
}

/**
 * Guided installation of WSL + Ubuntu + tmux (Windows). Never starts without
 * the user's explicit confirmation (`InstallWslRequest`).
 */
export const InstallWslRequestSchema = z.object({ confirm: z.literal(true) }).strict();
export type InstallWslRequest = z.infer<typeof InstallWslRequestSchema>;
export type WslInstallStepId = 'wsl' | 'distro' | 'init' | 'tmux';
export interface WslInstallStep {
  id: WslInstallStepId;
  state: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
}
/** Stable id of a user-facing installer message: the Renderer translates it. */
export type WslInstallMessageCode =
  | 'restart'
  | 'step-wsl'
  | 'step-distro'
  | 'step-init'
  | 'step-tmux'
  | 'unexpected'
  | 'unsupported'
  | 'still-incomplete';

export interface WslInstallStatus {
  phase: 'idle' | 'running' | 'needs-restart' | 'done' | 'failed';
  steps: WslInstallStep[];
  /** Last output lines (sanitized, no secrets). */
  log: string[];
  /** Fixed, user-facing explanation (English) when phase is failed / needs-restart. */
  message: string | null;
  /** Same explanation as a stable code, translated by the Renderer. Null when `message` is null. */
  messageCode: WslInstallMessageCode | null;
}

/** A WSL distribution as listed by `wsl -l -v`. */
export interface WslDistroInfo {
  name: string;
  /** WSL version of the distribution (1 or 2); null when it could not be read. */
  version: 1 | 2 | null;
  isDefault: boolean;
}

/**
 * Windows: which WSL distribution TermHub runs its terminals in. The choice
 * is stored by Main and applies at the next launch (running sessions stay in
 * their own distribution).
 */
export interface WslDistroSettings {
  /** False outside Windows. */
  supported: boolean;
  distros: WslDistroInfo[];
  /** The stored choice; null = automatic (Ubuntu, else the default distribution). */
  configured: string | null;
  /** TERMHUB_WSL_DISTRO is set: it wins over the stored choice. */
  lockedByEnvironment: boolean;
  /** The distribution in use since this launch; null when none could be selected. */
  active: string | null;
  /** The stored choice differs from `active`: relaunch TermHub to apply it. */
  restartRequired: boolean;
}

/** `distro: null` goes back to automatic. A named distribution must exist in `wsl -l`. */
export const SetWslDistroRequestSchema = z
  .object({ distro: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).nullable() })
  .strict();
export type SetWslDistroRequest = z.infer<typeof SetWslDistroRequestSchema>;

export interface SystemInfo {
  appVersion: string;
  platform: string;
  arch: string;
  versions: { electron: string; node: string; chrome: string };
  tmux: { available: true; path: string; version: string } | { available: false; reason: string; setup?: SetupGuide };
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

/**
 * Status of a TermHub session, reconciled by Main against tmux (spec §5.4):
 * - running: the tmux session exists and at least one client is attached.
 * - detached: the tmux session exists, no client attached.
 * - process_exited: the tmux session ended while its tmux server kept running
 *   (shell exited, explicit stop, process killed).
 * - recovery_required: the tmux session was lost with its tmux server (Mac
 *   reboot, server killed): last seen before the current server started.
 * - error: an operation on the session failed (e.g. relaunch failed).
 * 'running' never means an agent is actively working.
 */
export type SessionStatus = 'running' | 'detached' | 'process_exited' | 'recovery_required' | 'error';
export type AgentType = 'claude-code' | 'codex' | 'shell';

/** A TermHub session (metadata + reconciled status). */
export interface TermHubSession {
  id: string;
  projectId: string;
  name: string;
  agentType: AgentType;
  workingDirectory: string;
  /** Current tmux session name (changes on restart). */
  tmuxSessionName: string;
  status: SessionStatus;
  startup: SessionStartup;
  /**
   * Phase 8: the stored startup configuration could not be read (corrupted
   * value). `startup` is then `{ mode: 'shell' }`: a restart runs a plain
   * shell, never a guessed command. The UI says so.
   */
  startupUnreadable: boolean;
  /**
   * Phase 5: agent conversation id recorded by TermHub (Claude: the uuid
   * assigned with `--session-id` or given for resume; Codex: only an id given
   * by the user). null when unknown — never guessed.
   */
  externalSessionId: string | null;
  createdAt: number;
  updatedAt: number;
  lastActiveAt: number | null;
}

/** @deprecated Phase 2 name, kept for `projects.listSessions`. */
export type ProjectSession = TermHubSession;

/**
 * `sessions:list` result. Main reconciles every record against tmux before
 * answering (idempotent). Unknown non-prefixed tmux sessions are never listed.
 */
export interface SessionsListing {
  /** All TermHub sessions, ordered by project then creation time. */
  sessions: TermHubSession[];
  /** Managed (`termhub_` prefix) tmux sessions without a record. Never auto-deleted. */
  unlinked: TmuxSessionInfo[];
  /** false when tmux is unavailable: statuses are the last known ones, not reconciled. */
  reconciled: boolean;
  /** false when the database is unavailable: `sessions` is empty, every tmux session is unlinked, adopt is impossible. */
  databaseAvailable: boolean;
  /**
   * Phase 8: session rows that could not be read (partially corrupted
   * database) and are therefore NOT in `sessions`. They are never deleted
   * automatically; their tmux sessions, if alive, appear in `unlinked`.
   */
  unreadableRecords: number;
}

export type PickDirectoryResult = { canceled: true } | { canceled: false; path: string };

export interface DeleteProjectResult {
  deletedProjectId: string;
  /** Number of session metadata rows removed (tmux untouched). */
  deletedSessionMetadata: number;
}

/** Phase 5: what an installed agent CLI supports (from its own `--help`). */
export interface AgentCapabilities {
  /** Claude `--session-id <uuid>`: TermHub can know the conversation id at start. */
  assignSessionId: boolean;
  resumeById: boolean;
  continueLast: boolean;
  resumePicker: boolean;
}

/**
 * Phase 5: detection result for one agent.
 * - available: executable found and usable.
 * - missing: not found in the login-shell PATH.
 * - unsupported: found, but its version lacks an option TermHub needs (`reason`).
 * - error: found but `--version` / `--help` failed or timed out (`reason`).
 */
export interface AgentInfo {
  agentType: AgentType;
  name: string;
  status: 'available' | 'missing' | 'unsupported' | 'error';
  /** Absolute path of the executable when found. */
  path: string | null;
  version: string | null;
  reason: string | null;
  capabilities: AgentCapabilities;
  /** Official installation docs (opened by Main via agents.openDocs). */
  docsUrl: string;
}

export interface WorkspaceSnapshot {
  selectedProjectId: string | null;
  /** Phase 4: last session shown (persisted; restored in Phase 8). Phase 6: the active pane's session. */
  activeSessionId: string | null;
  /**
   * Phase 6: saved tabs/split layout, or null (never saved, or the stored JSON
   * no longer validates — it is then ignored, never "repaired" silently).
   * Main replaces `session` targets whose record no longer exists by
   * `{ kind: 'empty' }`; it does NOT check tmux liveness (the renderer shows
   * each pane's status from the session listing).
   */
  layout: WorkspaceLayout | null;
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
export interface SessionsChangedEvent {
  /** Ids of the TermHub sessions whose metadata/status changed (may be empty for unlinked changes). */
  sessionIds: string[];
}

// ---------------------------------------------------------------------------
// Preload API exposed as `window.termhub` (contextBridge)
// ---------------------------------------------------------------------------

export type Unsubscribe = () => void;

export interface TermHubApi {
  system: {
    getInfo(): Promise<IpcResult<SystemInfo>>;
    /** Phase 8: destructive-safe recovery of an unreadable database; requires prior user confirmation. */
    recoverDatabase(req: RecoverDatabaseRequest): Promise<IpcResult<RecoverDatabaseResult>>;
    /**
     * Phase 10: re-resolves the tmux executable (e.g. after the user ran
     * `brew install tmux`), starts the engine and reconciles if found.
     * Returns the updated SystemInfo (tmux.available tells the outcome).
     */
    recheckTmux(): Promise<IpcResult<SystemInfo>>;
    /** Windows: current state of the guided WSL installation. */
    getWslInstall(): Promise<IpcResult<WslInstallStatus>>;
    /** Windows: starts it (resolves with the first status; progress arrives through onWslInstallChanged). */
    installWsl(req: InstallWslRequest): Promise<IpcResult<WslInstallStatus>>;
    /** Windows: the distributions and the stored choice. */
    getWslDistros(): Promise<IpcResult<WslDistroSettings>>;
    /** Windows: stores the choice (applied at the next launch). */
    setWslDistro(req: SetWslDistroRequest): Promise<IpcResult<WslDistroSettings>>;
    onWslInstallChanged(listener: (status: WslInstallStatus) => void): Unsubscribe;
    getImportCandidate(): Promise<IpcResult<ImportCandidate>>;
    importDevData(req: ImportDevDataRequest): Promise<IpcResult<ImportDevDataResult>>;
  };
  /** Post-MVP: "new version available" notice. */
  updates: {
    getStatus(): Promise<IpcResult<UpdateStatus>>;
    /** Explicit "Check now" (Settings). Refused (state unchanged) while disabled. */
    checkNow(): Promise<IpcResult<UpdateStatus>>;
    setEnabled(req: SetUpdatesEnabledRequest): Promise<IpcResult<UpdateStatus>>;
    onChanged(listener: (status: UpdateStatus) => void): Unsubscribe;
  };
  /**
   * Settings lot 2: terminal appearance (Session > Project > Global) and
   * behavior. Every mutation returns the full new state and also emits
   * `onChanged` to all windows.
   */
  appearance: {
    getState(): Promise<IpcResult<AppearanceState>>;
    setGlobal(req: SetGlobalAppearanceRequest): Promise<IpcResult<AppearanceState>>;
    setBehavior(req: SetTerminalBehaviorRequest): Promise<IpcResult<AppearanceState>>;
    setProject(req: SetProjectAppearanceRequest): Promise<IpcResult<AppearanceState>>;
    setSession(req: SetSessionAppearanceRequest): Promise<IpcResult<AppearanceState>>;
    saveTheme(req: SaveCustomThemeRequest): Promise<IpcResult<AppearanceState>>;
    deleteTheme(req: DeleteCustomThemeRequest): Promise<IpcResult<AppearanceState>>;
    exportTheme(req: ExportThemeRequest): Promise<IpcResult<ExportThemeResult>>;
    onChanged(listener: (state: AppearanceState) => void): Unsubscribe;
  };
  /**
   * Settings lot 3: General preferences and the macOS login item. Mutations
   * return the new state and also emit `onChanged` to all windows.
   */
  general: {
    getState(): Promise<IpcResult<GeneralState>>;
    setPreferences(req: SetGeneralPreferencesRequest): Promise<IpcResult<GeneralState>>;
    setLaunchAtLogin(req: SetLaunchAtLoginRequest): Promise<IpcResult<GeneralState>>;
    openLoginItemsSettings(): Promise<IpcResult<{ opened: true }>>;
    onChanged(listener: (state: GeneralState) => void): Unsubscribe;
  };
  /**
   * Settings lot 4: appearance of the TermHub interface (not the terminals).
   * `set` returns the new state and also emits `onChanged` to all windows.
   */
  uiAppearance: {
    getState(): Promise<IpcResult<UiAppearanceState>>;
    set(req: SetUiAppearanceRequest): Promise<IpcResult<UiAppearanceState>>;
    onChanged(listener: (state: UiAppearanceState) => void): Unsubscribe;
  };
  /**
   * Settings lot 5: workspace & sessions and agent preferences. `set` returns
   * the new preferences and also emits `onChanged` to all windows.
   */
  workspacePreferences: {
    get(): Promise<IpcResult<WorkspacePreferences>>;
    set(req: SetWorkspacePreferencesRequest): Promise<IpcResult<WorkspacePreferences>>;
    onChanged(listener: (prefs: WorkspacePreferences) => void): Unsubscribe;
  };
  /**
   * Settings lot 6: interface language. `set` returns the new state, rebuilds
   * the native menu and emits `onChanged` to all windows.
   */
  language: {
    getState(): Promise<IpcResult<LanguageState>>;
    set(req: SetLanguageRequest): Promise<IpcResult<LanguageState>>;
    onChanged(listener: (state: LanguageState) => void): Unsubscribe;
  };
  /** Phase 8 (review fix): unreadable rows that still hold a unique key. */
  records: {
    listUnreadable(): Promise<IpcResult<UnreadableRecord[]>>;
    deleteUnreadable(req: DeleteUnreadableRecordRequest): Promise<IpcResult<{ deleted: true }>>;
  };
  projects: {
    list(): Promise<IpcResult<Project[]>>;
    /** Opens the native macOS folder picker (attached to the calling window). */
    pickDirectory(req?: PickDirectoryRequest): Promise<IpcResult<PickDirectoryResult>>;
    create(req: CreateProjectRequest): Promise<IpcResult<Project>>;
    update(req: UpdateProjectRequest): Promise<IpcResult<Project>>;
    relocate(req: RelocateProjectRequest): Promise<IpcResult<Project>>;
    delete(req: DeleteProjectRequest): Promise<IpcResult<DeleteProjectResult>>;
    listSessions(req: ProjectIdRequest): Promise<IpcResult<ProjectSession[]>>;
  };
  workspace: {
    get(): Promise<IpcResult<WorkspaceSnapshot>>;
    selectProject(req: SelectProjectRequest): Promise<IpcResult<WorkspaceSnapshot>>;
    selectSession(req: SelectSessionRequest): Promise<IpcResult<WorkspaceSnapshot>>;
    /** Phase 6: persists the tabs/split layout (the renderer debounces calls). */
    saveLayout(req: SaveWorkspaceLayoutRequest): Promise<IpcResult<void>>;
  };
  /** Phase 7: READ-ONLY Git status (TermHub never commits, pushes, pulls, fetches or switches branches). */
  git: {
    status(req: GitStatusRequest): Promise<IpcResult<GitStatus>>;
  };
  /**
   * Agent Intelligence phase 1: READ-ONLY File Changes Explorer. Requests
   * carry ids only (never a path): a file is designated by an entry id of a
   * scan Main produced itself. No action ever modifies a file or the repository.
   */
  changes: {
    list(req: ChangesListRequest): Promise<IpcResult<ChangesListing>>;
    diff(req: ChangesDiffRequest): Promise<IpcResult<FileDiff>>;
    /** Shows the file in Finder (never opens or runs it). */
    reveal(req: ChangesRevealRequest): Promise<IpcResult<void>>;
  };
  /**
   * Agent Intelligence phase 2: READ-ONLY Skills Explorer. Requests carry ids
   * only (never a path). Nothing is executed, created, modified or deleted.
   */
  skills: {
    list(req: SkillsListRequest): Promise<IpcResult<SkillsListing>>;
    /** Full SKILL.md / command file content (bounded), as untrusted data. */
    read(req: SkillsEntryRequest): Promise<IpcResult<SkillContent>>;
    /** Shows the file in Finder (never opens or runs it). */
    reveal(req: SkillsEntryRequest): Promise<IpcResult<void>>;
    /** The Skills view is visible (watch its locations) or hidden (stop watching). */
    watch(req: SkillsWatchRequest): Promise<IpcResult<void>>;
    onInvalidated(listener: (event: SkillsInvalidatedEvent) => void): Unsubscribe;
  };
  /**
   * Agent Intelligence phase 3: READ-ONLY Agent Command Center. The static
   * catalog of one agent resolved against its installed version and top-level
   * `--help` (from the Phase 5 detection). There is deliberately no channel to
   * run, insert or open anything: copy happens in the Renderer.
   */
  commands: {
    list(req: CommandsListRequest): Promise<IpcResult<CommandsListing>>;
  };
  /**
   * Commands run in a shell session, as recorded by the shell itself. Listing
   * and forgetting only: re-running is done by inserting text into the
   * terminal (never executed by this API).
   */
  shellHistory: {
    list(req: ShellHistoryListRequest): Promise<IpcResult<ShellHistoryListing>>;
    clear(req: ShellHistoryClearRequest): Promise<IpcResult<void>>;
  };
  /**
   * Agent Intelligence phase 4: READ-ONLY Agent Inspector. One snapshot of a
   * session aggregated from existing sources, by session id only. It never
   * writes, sends keys, kills or runs anything.
   */
  inspector: {
    snapshot(req: InspectorSnapshotRequest): Promise<IpcResult<InspectorSnapshot>>;
  };
  /**
   * Phase 12: background ASCII art (v1 reduced scope). Never writes to the
   * tmux/xterm.js data stream; a separate visual layer the Renderer hides on
   * session activity.
   */
  terminalArt: {
    getPreferences(): Promise<IpcResult<TerminalArtPreferences>>;
    setPreferences(req: TerminalArtPreferences): Promise<IpcResult<TerminalArtPreferences>>;
    listImages(): Promise<IpcResult<TerminalArtImageInfo[]>>;
    importImage(req: ImportTerminalArtImageRequest): Promise<IpcResult<TerminalArtImageInfo>>;
    deleteImage(req: DeleteTerminalArtImageRequest): Promise<IpcResult<{ deleted: true }>>;
    getRendered(req: GetRenderedTerminalArtRequest): Promise<IpcResult<TerminalArtRendered>>;
  };
  /** Phase 6: native editing commands run by Main on the calling window. */
  edit: {
    paste(): Promise<IpcResult<void>>;
  };
  /** Phase 6: native application menu commands (Main -> Renderer). */
  menu: {
    onCommand(listener: (event: MenuCommandEvent) => void): Unsubscribe;
  };
  /** Phase 4 — session manager. Attach/detach stay on `terminal` (by tmux session name). */
  /** Phase 5 — agent registry. TermHub never installs or authenticates an agent. */
  agents: {
    list(req?: ListAgentsRequest): Promise<IpcResult<AgentInfo[]>>;
    openDocs(req: OpenAgentDocsRequest): Promise<IpcResult<void>>;
    /** Phase 11: best-effort context usage for a session's Claude Code conversation. */
    claudeUsage(req: ClaudeUsageRequest): Promise<IpcResult<ClaudeUsageStatus>>;
  };
  sessions: {
    list(): Promise<IpcResult<SessionsListing>>;
    /** Creates the record AND its tmux session (status 'detached'); attach afterwards. */
    create(req: CreateTermHubSessionRequest): Promise<IpcResult<TermHubSession>>;
    rename(req: RenameSessionRequest): Promise<IpcResult<TermHubSession>>;
    /** Destructive (kills processes); requires prior user confirmation. Keeps metadata. */
    stop(req: StopSessionRequest): Promise<IpcResult<TermHubSession>>;
    restart(req: RestartSessionRequest): Promise<IpcResult<TermHubSession>>;
    /** Metadata only; refused while live. */
    delete(req: DeleteSessionRequest): Promise<IpcResult<void>>;
    adopt(req: AdoptSessionRequest): Promise<IpcResult<TermHubSession>>;
    onChanged(listener: (event: SessionsChangedEvent) => void): Unsubscribe;
  };
  terminal: {
    attach(req: AttachRequest): Promise<IpcResult<AttachResult>>;
    detach(req: DetachRequest): Promise<IpcResult<void>>;
    write(req: WriteRequest): void;
    resize(req: ResizeRequest): void;
    /** Flow control: call after xterm has processed `bytes` of terminal:data for this client. */
    ack(req: AckRequest): void;
    getSessionInfo(req: SessionInfoRequest): Promise<IpcResult<TmuxSessionDetails>>;
    /**
     * Destructive: kills the tmux session and its processes. Requires prior
     * user confirmation. Phase 4: meant for UNLINKED sessions; for a session
     * with a record use `sessions.stop` (Main still marks a linked record
     * process_exited if this is used).
     */
    killSession(req: KillSessionRequest): Promise<IpcResult<void>>;
    /** Opens a file path found in the output with the default app, or reveals it in Finder when it could run. */
    openPath(req: OpenTerminalPathRequest): Promise<IpcResult<OpenTerminalPathResult>>;
    /**
     * Absolute path of a file the user dropped on a terminal (Electron
     * `webUtils.getPathForFile`, preload only, no IPC, no file access).
     * '' when the object is not a dropped file. The renderer only TYPES the
     * quoted path into the prompt (never runs it).
     */
    pathForDroppedFile(file: File): string;
    onData(listener: (event: TerminalDataEvent) => void): Unsubscribe;
    onAttached(listener: (event: TerminalAttachedEvent) => void): Unsubscribe;
    onDetached(listener: (event: TerminalDetachedEvent) => void): Unsubscribe;
    onExited(listener: (event: TerminalExitedEvent) => void): Unsubscribe;
    onError(listener: (event: TerminalErrorEvent) => void): Unsubscribe;
  };
}
