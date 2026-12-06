import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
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
  TerminalCreateSession: 'terminal:create-session',
  TerminalListSessions: 'terminal:list-sessions',
  TerminalAttach: 'terminal:attach',
  TerminalDetach: 'terminal:detach',
  TerminalGetSessionInfo: 'terminal:get-session-info',
  TerminalKillSession: 'terminal:kill-session',
  ProjectsList: 'projects:list',
  ProjectsPickDirectory: 'projects:pick-directory',
  ProjectsCreate: 'projects:create',
  ProjectsUpdate: 'projects:update',
  ProjectsRelocate: 'projects:relocate',
  ProjectsDelete: 'projects:delete',
  ProjectsListSessions: 'projects:list-sessions',
  WorkspaceGet: 'workspace:get',
  WorkspaceSelectProject: 'workspace:select-project',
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
  },
  projects: {
    list: () => ipcRenderer.invoke(InvokeChannel.ProjectsList),
    pickDirectory: () => ipcRenderer.invoke(InvokeChannel.ProjectsPickDirectory),
    create: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsCreate, req),
    update: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsUpdate, req),
    relocate: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsRelocate, req),
    delete: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsDelete, req),
    listSessions: (req) => ipcRenderer.invoke(InvokeChannel.ProjectsListSessions, req),
  },
  workspace: {
    get: () => ipcRenderer.invoke(InvokeChannel.WorkspaceGet),
    selectProject: (req) => ipcRenderer.invoke(InvokeChannel.WorkspaceSelectProject, req),
  },
  terminal: {
    createSession: (req) => ipcRenderer.invoke(InvokeChannel.TerminalCreateSession, req),
    listSessions: () => ipcRenderer.invoke(InvokeChannel.TerminalListSessions),
    attach: (req) => ipcRenderer.invoke(InvokeChannel.TerminalAttach, req),
    detach: (req) => ipcRenderer.invoke(InvokeChannel.TerminalDetach, req),
    write: (req) => ipcRenderer.send(SendChannel.TerminalWrite, req),
    resize: (req) => ipcRenderer.send(SendChannel.TerminalResize, req),
    ack: (req) => ipcRenderer.send(SendChannel.TerminalAck, req),
    getSessionInfo: (req) => ipcRenderer.invoke(InvokeChannel.TerminalGetSessionInfo, req),
    killSession: (req) => ipcRenderer.invoke(InvokeChannel.TerminalKillSession, req),
    onData: (listener) => subscribe(EventChannel.TerminalData, listener),
    onAttached: (listener) => subscribe(EventChannel.TerminalAttached, listener),
    onDetached: (listener) => subscribe(EventChannel.TerminalDetached, listener),
    onExited: (listener) => subscribe(EventChannel.TerminalExited, listener),
    onError: (listener) => subscribe(EventChannel.TerminalError, listener),
  },
};

contextBridge.exposeInMainWorld('termhub', api);
