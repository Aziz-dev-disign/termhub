import { InspectorSnapshotRequestSchema, InvokeChannel } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Agent Intelligence phase 4: READ-ONLY Agent Inspector. One channel,
 * `inspector:snapshot`, whose strict request is a session id and an optional
 * detection refresh: never a path, a command or a tmux name. There is
 * deliberately no channel that writes, types, stops or opens anything.
 */
export function registerInspectorHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'inspector'>): void {
  const { inspector } = ctx;
  ipc.handleInvoke(InvokeChannel.InspectorSnapshot, InspectorSnapshotRequestSchema, (req) => inspector.snapshot(req));
}
