import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { AppContext } from '../services/app-context';
import { createIpcRegistrar, type IpcRegistrar } from './ipc-helper';
import { registerAgentHandlers } from './agents';
import { registerAppearanceHandlers } from './appearance';
import { registerChangesHandlers } from './changes';
import { registerCommandsHandlers } from './commands';
import { registerShellHistoryHandlers } from './shell-history';
import { registerGeneralHandlers } from './general';
import { registerGitHandlers } from './git';
import { registerInspectorHandlers } from './inspector';
import { registerLanguageHandlers } from './language';
import { registerProjectHandlers } from './projects';
import { registerRecordHandlers } from './records';
import { registerSessionHandlers } from './sessions';
import { registerSkillsHandlers } from './skills';
import { registerSystemHandlers } from './system';
import { registerTerminalHandlers } from './terminal';
import { registerTerminalArtHandlers } from './terminal-art';
import { registerUiAppearanceHandlers } from './ui-appearance';
import { registerUpdateHandlers } from './updates';
import { registerWorkspaceHandlers } from './workspace';
import { registerWorkspacePreferencesHandlers } from './workspace-preferences';

export type MainIpcRegistrar = IpcRegistrar<IpcMainInvokeEvent, IpcMainEvent>;

let registered = false;

/** Registers every IPC channel of the contract, per domain. Call once. */
export function registerIpcHandlers(ctx: AppContext): void {
  if (registered) throw new Error('IPC handlers are already registered');
  registered = true;

  const ipc: MainIpcRegistrar = createIpcRegistrar<IpcMainInvokeEvent, IpcMainEvent>({
    ipcMain,
    isTrustedSender: (event) => ctx.senderValidator.isTrusted(event),
    logger: ctx.createLogger('ipc'),
  });

  registerSystemHandlers(ipc, ctx);
  registerTerminalHandlers(ipc, ctx);
  registerProjectHandlers(ipc, ctx);
  registerWorkspaceHandlers(ipc, ctx);
  registerSessionHandlers(ipc, ctx);
  registerAgentHandlers(ipc, ctx);
  registerGitHandlers(ipc, ctx);
  registerChangesHandlers(ipc, ctx);
  registerSkillsHandlers(ipc, ctx);
  registerCommandsHandlers(ipc, ctx);
  registerShellHistoryHandlers(ipc, ctx);
  registerInspectorHandlers(ipc, ctx);
  registerRecordHandlers(ipc, ctx);
  registerUpdateHandlers(ipc, ctx);
  registerTerminalArtHandlers(ipc, ctx);
  registerAppearanceHandlers(ipc, ctx);
  registerGeneralHandlers(ipc, ctx);
  registerUiAppearanceHandlers(ipc, ctx);
  registerWorkspacePreferencesHandlers(ipc, ctx);
  registerLanguageHandlers(ipc, ctx);
}
