import { InvokeChannel, ShellHistoryClearRequestSchema, ShellHistoryListRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import { SessionRecordNotFoundError } from '../services/errors';
import type { MainIpcRegistrar } from './index';

/**
 * Shell command history. Read-only listing and an explicit, confirmed clear:
 * nothing here runs, types or sends anything to a terminal (re-running a
 * command is the renderer inserting text into the terminal, as a paste).
 */
export function registerShellHistoryHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'shellHistory' | 'database'>): void {
  const record = (sessionId: string) => {
    const found = ctx.database.database?.sessions.getById(sessionId);
    if (!found) throw new SessionRecordNotFoundError();
    return found;
  };

  ipc.handleInvoke(InvokeChannel.ShellHistoryList, ShellHistoryListRequestSchema, (req) => {
    const r = record(req.sessionId);
    return ctx.shellHistory.list(r.id, r.tmuxSessionName, r.agentType);
  });

  ipc.handleInvoke(InvokeChannel.ShellHistoryClear, ShellHistoryClearRequestSchema, async (req) => {
    await ctx.shellHistory.clear(record(req.sessionId).tmuxSessionName);
    return undefined;
  });
}
