import { GitStatusRequestSchema, InvokeChannel } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/** Phase 7: READ-ONLY Git status. The request carries ids only (strict schema: never a path). */
export function registerGitHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'git'>): void {
  const { git } = ctx;
  ipc.handleInvoke(InvokeChannel.GitStatus, GitStatusRequestSchema, (req) => git.status(req));
}
