import { DeleteUnreadableRecordRequestSchema, InvokeChannel } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Phase 8 (review fix) — unreadable records. Thin handlers (sender check +
 * Zod in the registrar). Deletion requires `confirm: true` (strict schema),
 * removes metadata only and broadcasts `sessions:changed`.
 */
export function registerRecordHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'records'>): void {
  const { records } = ctx;
  ipc.handleInvoke(InvokeChannel.RecordsListUnreadable, null, () => records.list());
  ipc.handleInvoke(InvokeChannel.RecordsDeleteUnreadable, DeleteUnreadableRecordRequestSchema, (req) =>
    records.delete(req),
  );
}
