import { InvokeChannel, SelectProjectRequestSchema, SelectSessionRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

export function registerWorkspaceHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'workspace'>): void {
  const { workspace } = ctx;
  ipc.handleInvoke(InvokeChannel.WorkspaceGet, null, () => workspace.get());
  ipc.handleInvoke(InvokeChannel.WorkspaceSelectProject, SelectProjectRequestSchema, (req) =>
    workspace.selectProject(req.projectId),
  );
  ipc.handleInvoke(InvokeChannel.WorkspaceSelectSession, SelectSessionRequestSchema, (req) =>
    workspace.selectSession(req.sessionId),
  );
}
