import {
  AdoptSessionRequestSchema,
  CreateTermHubSessionRequestSchema,
  DeleteSessionRequestSchema,
  InvokeChannel,
  RenameSessionRequestSchema,
  RestartSessionRequestSchema,
  StopSessionRequestSchema,
} from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Phase 4 — session manager. Thin handlers: rules live in SessionService.
 * Destructive channels (stop, delete) require `confirm: true` in the schema.
 */
export function registerSessionHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'sessions'>): void {
  const { sessions } = ctx;
  ipc.handleInvoke(InvokeChannel.SessionsList, null, () => sessions.list());
  ipc.handleInvoke(InvokeChannel.SessionsCreate, CreateTermHubSessionRequestSchema, (req) => sessions.create(req));
  ipc.handleInvoke(InvokeChannel.SessionsRename, RenameSessionRequestSchema, (req) => sessions.rename(req.id, req.name));
  ipc.handleInvoke(InvokeChannel.SessionsStop, StopSessionRequestSchema, (req) => sessions.stop(req.id));
  ipc.handleInvoke(InvokeChannel.SessionsRestart, RestartSessionRequestSchema, (req) => sessions.restart(req));
  ipc.handleInvoke(InvokeChannel.SessionsDelete, DeleteSessionRequestSchema, async (req) => {
    await sessions.delete(req.id);
    return undefined;
  });
  ipc.handleInvoke(InvokeChannel.SessionsAdopt, AdoptSessionRequestSchema, (req) => sessions.adopt(req));
}
