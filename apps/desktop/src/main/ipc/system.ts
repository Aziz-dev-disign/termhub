import { InvokeChannel, RecoverDatabaseRequestSchema } from '@termhub/shared';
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
}
