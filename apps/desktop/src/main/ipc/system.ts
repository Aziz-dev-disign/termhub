import { ImportDevDataRequestSchema, InstallWslRequestSchema, InvokeChannel, RecoverDatabaseRequestSchema, SetWslDistroRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

export function registerSystemHandlers(ipc: MainIpcRegistrar, ctx: AppContext): void {
  ipc.handleInvoke(InvokeChannel.SystemGetInfo, null, () => ctx.systemInfo.getInfo());
  // Phase 6: native paste into the trusted sender's focused element (xterm's
  // textarea fires its own `paste` event). No clipboard data crosses IPC.
  ipc.handleInvoke(InvokeChannel.EditPaste, null, (_input, event) => {
    event.sender.paste();
  });
  // Phase 8: the renderer must have obtained the user's confirmation
  // (`confirm: true`, strict schema). Refused unless the database status is
  // `error` + `recoverable` (DATABASE_NOT_RECOVERABLE).
  ipc.handleInvoke(InvokeChannel.SystemRecoverDatabase, RecoverDatabaseRequestSchema, () => ctx.recovery.recover());
  // Phase 10: "Check again" on the tmux onboarding screen. No payload.
  ipc.handleInvoke(InvokeChannel.SystemRecheckTmux, null, () => ctx.tmuxRecheck.recheck());
  // Windows: guided WSL installation. `confirm: true` only (strict): the user confirmed in the dialog.
  ipc.handleInvoke(InvokeChannel.SystemGetWslInstall, null, () => ctx.wslInstaller.getStatus());
  ipc.handleInvoke(InvokeChannel.SystemInstallWsl, InstallWslRequestSchema, () => ctx.wslInstaller.start());
  // Windows: the WSL distribution (stored choice applied at the next launch; never touches a session).
  ipc.handleInvoke(InvokeChannel.SystemGetWslDistros, null, () => ctx.wslDistroSettings.get());
  ipc.handleInvoke(InvokeChannel.SystemSetWslDistro, SetWslDistroRequestSchema, (input) => ctx.wslDistroSettings.set(input));
  // Phase 10: the source location is decided by Main only; the renderer only
  // learns whether an import is possible and the counts.
  ipc.handleInvoke(InvokeChannel.SystemGetImportCandidate, null, () => ctx.devImport.getCandidate());
  // Phase 10: `confirm: true` only (strict): the user confirmed in the dialog.
  ipc.handleInvoke(InvokeChannel.SystemImportDevData, ImportDevDataRequestSchema, () => ctx.devImport.importDevData());
}
