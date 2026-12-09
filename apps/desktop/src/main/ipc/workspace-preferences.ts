import { InvokeChannel, SetWorkspacePreferencesRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Settings lot 5 — Workspace & Sessions, Agents & CLI. Thin handlers:
 * persistence and the `workspace-preferences:changed` broadcast live in
 * WorkspacePreferencesService.
 */
export function registerWorkspacePreferencesHandlers(
  ipc: MainIpcRegistrar,
  ctx: Pick<AppContext, 'workspacePreferences'>,
): void {
  const { workspacePreferences } = ctx;
  ipc.handleInvoke(InvokeChannel.WorkspacePreferencesGet, null, () => workspacePreferences.get());
  ipc.handleInvoke(InvokeChannel.WorkspacePreferencesSet, SetWorkspacePreferencesRequestSchema, (req) =>
    workspacePreferences.set(req),
  );
}
