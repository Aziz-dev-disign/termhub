import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type {
  EventChannel as EventChannelMap,
  InvokeChannel as InvokeChannelMap,
  SendChannel as SendChannelMap,
  TermHubApi,
  Unsubscribe,
} from '@termhub/shared';

/*
 * Sandboxed preload: it can only require('electron'). Channel names are
 * redeclared locally (type-checked against the shared contract with
 * `satisfies`) so that the runtime bundle does not pull `@termhub/shared`
 * and therefore zod.
 */
const InvokeChannel = {
  SystemGetInfo: 'system:get-info',
  EditPaste: 'edit:paste',
  TerminalAttach: 'terminal:attach',
  TerminalDetach: 'terminal:detach',
  TerminalGetSessionInfo: 'terminal:get-session-info',
  TerminalKillSession: 'terminal:kill-session',
  TerminalOpenPath: 'terminal:open-path',
  ProjectsList: 'projects:list',
  ProjectsPickDirectory: 'projects:pick-directory',
  ProjectsCreate: 'projects:create',
  ProjectsUpdate: 'projects:update',
  ProjectsRelocate: 'projects:relocate',
  ProjectsDelete: 'projects:delete',
  ProjectsListSessions: 'projects:list-sessions',
  WorkspaceGet: 'workspace:get',
  WorkspaceSelectProject: 'workspace:select-project',
  SessionsList: 'sessions:list',
  SessionsCreate: 'sessions:create',
  SessionsRename: 'sessions:rename',
  SessionsStop: 'sessions:stop',
  SessionsRestart: 'sessions:restart',
  SessionsDelete: 'sessions:delete',
  SessionsAdopt: 'sessions:adopt',
  WorkspaceSelectSession: 'workspace:select-session',
  AgentsList: 'agents:list',
  AgentsOpenDocs: 'agents:open-docs',
  AgentsClaudeUsage: 'agents:claude-usage',
  TerminalArtGetPreferences: 'terminal-art:get-preferences',
  TerminalArtSetPreferences: 'terminal-art:set-preferences',
  TerminalArtListImages: 'terminal-art:list-images',
  TerminalArtImportImage: 'terminal-art:import-image',
  TerminalArtDeleteImage: 'terminal-art:delete-image',
  TerminalArtGetRendered: 'terminal-art:get-rendered',
  WorkspaceSaveLayout: 'workspace:save-layout',
  GitStatus: 'git:status',
  ChangesList: 'changes:list',
  ChangesDiff: 'changes:diff',
  ChangesReveal: 'changes:reveal',
  SkillsList: 'skills:list',
  SkillsRead: 'skills:read',
  SkillsReveal: 'skills:reveal',
  SkillsWatch: 'skills:watch',
  CommandsList: 'commands:list',
  ShellHistoryList: 'shell-history:list',
  ShellHistoryClear: 'shell-history:clear',
  InspectorSnapshot: 'inspector:snapshot',
  SystemRecoverDatabase: 'system:recover-database',
  SystemRecheckTmux: 'system:recheck-tmux',
  SystemGetWslInstall: 'system:get-wsl-install',
  SystemInstallWsl: 'system:install-wsl',
  SystemGetWslDistros: 'system:get-wsl-distros',
  SystemSetWslDistro: 'system:set-wsl-distro',
  SystemGetImportCandidate: 'system:get-import-candidate',
  SystemImportDevData: 'system:import-dev-data',
  RecordsListUnreadable: 'records:list-unreadable',
  RecordsDeleteUnreadable: 'records:delete-unreadable',
  UpdatesGetStatus: 'updates:get-status',
  UpdatesCheckNow: 'updates:check-now',
  UpdatesSetEnabled: 'updates:set-enabled',
  AppearanceGetState: 'appearance:get-state',
  AppearanceSetGlobal: 'appearance:set-global',
  AppearanceSetBehavior: 'appearance:set-behavior',
  AppearanceSetProject: 'appearance:set-project',
  AppearanceSetSession: 'appearance:set-session',
  AppearanceSaveTheme: 'appearance:save-theme',
  AppearanceDeleteTheme: 'appearance:delete-theme',
  AppearanceExportTheme: 'appearance:export-theme',
  GeneralGetState: 'general:get-state',
  GeneralSetPreferences: 'general:set-preferences',
  GeneralSetLaunchAtLogin: 'general:set-launch-at-login',
  GeneralOpenLoginItemsSettings: 'general:open-login-items-settings',
  UiAppearanceGetState: 'ui-appearance:get-state',
  UiAppearanceSet: 'ui-appearance:set',
  WorkspacePreferencesGet: 'workspace-preferences:get',
  WorkspacePreferencesSet: 'workspace-preferences:set',
  LanguageGetState: 'language:get-state',
  LanguageSet: 'language:set',
} as const satisfies typeof InvokeChannelMap;

const SendChannel = {
  TerminalWrite: 'terminal:write',
  TerminalResize: 'terminal:resize',
  TerminalAck: 'terminal:ack',
} as const satisfies typeof SendChannelMap;

const EventChannel = {
  TerminalData: 'terminal:data',
  TerminalAttached: 'terminal:attached',
  TerminalDetached: 'terminal:detached',
  TerminalExited: 'terminal:exited',
  TerminalError: 'terminal:error',
  SessionsChanged: 'sessions:changed',
  MenuCommand: 'menu:command',
  UpdatesChanged: 'updates:changed',
  WslInstallChanged: 'system:wsl-install-changed',
  AppearanceChanged: 'appearance:changed',
  GeneralChanged: 'general:changed',
  UiAppearanceChanged: 'ui-appearance:changed',
  WorkspacePreferencesChanged: 'workspace-preferences:changed',
  LanguageChanged: 'language:changed',
  SkillsInvalidated: 'skills:invalidated',
} as const satisfies typeof EventChannelMap;

type EventChannelName = (typeof EventChannel)[keyof typeof EventChannel];

/** Subscribes without ever exposing the IpcRendererEvent to the page. */
function subscribe<T>(channel: EventChannelName, listener: (payload: T) => void): Unsubscribe {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api: TermHubApi = {
  system: {
    getInfo: () => ipcRenderer.invoke(InvokeChannel.SystemGetInfo),
    recoverDatabase: (req) => ipcRenderer.invoke(InvokeChannel.SystemRecoverDatabase, req),
    recheckTmux: () => ipcRenderer.invoke(InvokeChannel.SystemRecheckTmux),
    getWslInstall: () => ipcRenderer.invoke(InvokeChannel.SystemGetWslInstall),
    installWsl: (req) => ipcRenderer.invoke(InvokeChannel.SystemInstallWsl, req),
    getWslDistros: () => ipcRenderer.invoke(InvokeChannel.SystemGetWslDistros),
    setWslDistro: (req) => ipcRenderer.invoke(InvokeChannel.SystemSetWslDistro, req),
    onWslInstallChanged: (listener) => subscribe(EventChannel.WslInstallChanged, listener),
    getImportCandidate: () => ipcRenderer.invoke(InvokeChannel.SystemGetImportCandidate),
    importDevData: (req) => ipcRenderer.invoke(InvokeChannel.SystemImportDevData, req),
  },
  updates: {
    getStatus: () => ipcRenderer.invoke(InvokeChannel.UpdatesGetStatus),
    checkNow: () => ipcRenderer.invoke(InvokeChannel.UpdatesCheckNow),
    setEnabled: (req) => ipcRenderer.invoke(InvokeChannel.UpdatesSetEnabled, req),
    onChanged: (listener) => subscribe(EventChannel.UpdatesChanged, listener),
  },
  appearance: {
    getState: () => ipcRenderer.invoke(InvokeChannel.AppearanceGetState),
    setGlobal: (req) => ipcRenderer.invoke(InvokeChannel.AppearanceSetGlobal, req),
    setBehavior: (req) => ipcRenderer.invoke(InvokeChannel.AppearanceSetBehavior, req),
    setProject: (req) => ipcRenderer.invoke(InvokeChannel.AppearanceSetProject, req),
    setSession: (req) => ipcRenderer.invoke(InvokeChannel.AppearanceSetSession, req),
    saveTheme: (req) => ipcRenderer.invoke(InvokeChannel.AppearanceSaveTheme, req),
    deleteTheme: (req) => ipcRenderer.invoke(InvokeChannel.AppearanceDeleteTheme, req),
    exportTheme: (req) => ipcRenderer.invoke(InvokeChannel.AppearanceExportTheme, req),
    onChanged: (listener) => subscribe(EventChannel.AppearanceChanged, listener),
  },
  general: {
    getState: () => ipcRenderer.invoke(InvokeChannel.GeneralGetState),
    setPreferences: (req) => ipcRenderer.invoke(InvokeChannel.GeneralSetPreferences, req),
    setLaunchAtLogin: (req) => ipcRenderer.invoke(InvokeChannel.GeneralSetLaunchAtLogin, req),
    // No argument: the System Settings URL is fixed in Main.
    openLoginItemsSettings: () => ipcRenderer.invoke(InvokeChannel.GeneralOpenLoginItemsSettings),
    onChanged: (listener) => subscribe(EventChannel.GeneralChanged, listener),
  },
  uiAppearance: {
    getState: () => ipcRenderer.invoke(InvokeChannel.UiAppearanceGetState),
    set: (req) => ipcRenderer.invoke(InvokeChannel.UiAppearanceSet, req),
    onChanged: (listener) => subscribe(EventChannel.UiAppearanceChanged, listener),
  },
  workspacePreferences: {
    get: () => ipcRenderer.invoke(InvokeChannel.WorkspacePreferencesGet),
    set: (req) => ipcRenderer.invoke(InvokeChannel.WorkspacePreferencesSet, req),
    onChanged: (listener) => subscribe(EventChannel.WorkspacePreferencesChanged, listener),
  },
  language: {
    getState: () => ipcRenderer.invoke(InvokeChannel.LanguageGetState),
    set: (req) => ipcRenderer.invoke(InvokeChannel.LanguageSet, req),
    onChanged: (listener) => subscribe(EventChannel.LanguageChanged, listener),
  },
  records: {
    listUnreadable: () => ipcRenderer.invoke(InvokeChannel.RecordsListUnreadable),
    deleteUnreadable: (req) => ipcRenderer.invoke(InvokeChannel.RecordsDeleteUnreadable, req),
  },
  edit: {
    paste: () => ipcRenderer.invoke(InvokeChannel.EditPaste),
  },
  projects: {
    list: () => ipcRenderer.invoke(InvokeChannel.ProjectsList),
    pickDirectory: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsPickDirectory, req),
    create: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsCreate, req),
    update: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsUpdate, req),
    relocate: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsRelocate, req),
    delete: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsDelete, req),
    listSessions: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsListSessions, req),
  },
  workspace: {
    get: () => ipcRenderer.invoke(InvokeChannel.WorkspaceGet),
    selectProject: (req) => ipcRenderer.invoke(InvokeChannel.WorkspaceSelectProject, req),
    selectSession: (req) => ipcRenderer.invoke(InvokeChannel.WorkspaceSelectSession, req),
    saveLayout: (req) => ipcRenderer.invoke(InvokeChannel.WorkspaceSaveLayout, req),
  },
  menu: {
    onCommand: (listener) => subscribe(EventChannel.MenuCommand, listener),
  },
  agents: {
    list: (req) => ipcRenderer.invoke(InvokeChannel.AgentsList, req),
    openDocs: (req) => ipcRenderer.invoke(InvokeChannel.AgentsOpenDocs, req),
    claudeUsage: (req) => ipcRenderer.invoke(InvokeChannel.AgentsClaudeUsage, req),
  },
  git: {
    status: (req) => ipcRenderer.invoke(InvokeChannel.GitStatus, req),
  },
  changes: {
    list: (req) => ipcRenderer.invoke(InvokeChannel.ChangesList, req),
    diff: (req) => ipcRenderer.invoke(InvokeChannel.ChangesDiff, req),
    reveal: (req) => ipcRenderer.invoke(InvokeChannel.ChangesReveal, req),
  },
  skills: {
    list: (req) => ipcRenderer.invoke(InvokeChannel.SkillsList, req),
    read: (req) => ipcRenderer.invoke(InvokeChannel.SkillsRead, req),
    reveal: (req) => ipcRenderer.invoke(InvokeChannel.SkillsReveal, req),
    watch: (req) => ipcRenderer.invoke(InvokeChannel.SkillsWatch, req),
    onInvalidated: (listener) => subscribe(EventChannel.SkillsInvalidated, listener),
  },
  commands: {
    list: (req) => ipcRenderer.invoke(InvokeChannel.CommandsList, req),
  },
  shellHistory: {
    list: (req) => ipcRenderer.invoke(InvokeChannel.ShellHistoryList, req),
    clear: (req) => ipcRenderer.invoke(InvokeChannel.ShellHistoryClear, req),
  },
  inspector: {
    snapshot: (req) => ipcRenderer.invoke(InvokeChannel.InspectorSnapshot, req),
  },
  terminalArt: {
    getPreferences: () => ipcRenderer.invoke(InvokeChannel.TerminalArtGetPreferences),
    setPreferences: (req) => ipcRenderer.invoke(InvokeChannel.TerminalArtSetPreferences, req),
    listImages: () => ipcRenderer.invoke(InvokeChannel.TerminalArtListImages),
    importImage: (req) => ipcRenderer.invoke(InvokeChannel.TerminalArtImportImage, req),
    deleteImage: (req) => ipcRenderer.invoke(InvokeChannel.TerminalArtDeleteImage, req),
    getRendered: (req) => ipcRenderer.invoke(InvokeChannel.TerminalArtGetRendered, req),
  },
  sessions: {
    list: () => ipcRenderer.invoke(InvokeChannel.SessionsList),
    create: (req) => ipcRenderer.invoke(InvokeChannel.SessionsCreate, req),
    rename: (req) => ipcRenderer.invoke(InvokeChannel.SessionsRename, req),
    stop: (req) => ipcRenderer.invoke(InvokeChannel.SessionsStop, req),
    restart: (req) => ipcRenderer.invoke(InvokeChannel.SessionsRestart, req),
    delete: (req) => ipcRenderer.invoke(InvokeChannel.SessionsDelete, req),
    adopt: (req) => ipcRenderer.invoke(InvokeChannel.SessionsAdopt, req),
    onChanged: (listener) => subscribe(EventChannel.SessionsChanged, listener),
  },
  terminal: {
    attach: (req) => ipcRenderer.invoke(InvokeChannel.TerminalAttach, req),
    detach: (req) => ipcRenderer.invoke(InvokeChannel.TerminalDetach, req),
    write: (req) => ipcRenderer.send(SendChannel.TerminalWrite, req),
    resize: (req) => ipcRenderer.send(SendChannel.TerminalResize, req),
    ack: (req) => ipcRenderer.send(SendChannel.TerminalAck, req),
    getSessionInfo: (req) => ipcRenderer.invoke(InvokeChannel.TerminalGetSessionInfo, req),
    killSession: (req) => ipcRenderer.invoke(InvokeChannel.TerminalKillSession, req),
    openPath: (req) => ipcRenderer.invoke(InvokeChannel.TerminalOpenPath, req),
    pathForDroppedFile: (file) => {
      if (!(file instanceof File)) return '';
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    },
    onData: (listener) => subscribe(EventChannel.TerminalData, listener),
    onAttached: (listener) => subscribe(EventChannel.TerminalAttached, listener),
    onDetached: (listener) => subscribe(EventChannel.TerminalDetached, listener),
    onExited: (listener) => subscribe(EventChannel.TerminalExited, listener),
    onError: (listener) => subscribe(EventChannel.TerminalError, listener),
  },
};

contextBridge.exposeInMainWorld('termhub', api);
