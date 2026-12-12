import {
  ChangesDiffRequestSchema,
  ChangesListRequestSchema,
  ChangesRevealRequestSchema,
  InvokeChannel,
} from '@termhub/shared';
import type { IpcMainInvokeEvent } from 'electron';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Agent Intelligence phase 1: READ-ONLY File Changes Explorer. Requests carry
 * ids only (strict schemas: never a path). A diff is cancelled by a newer diff
 * request of the same window (webContents id), or when that window goes away.
 */
export function registerChangesHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'changes'>): void {
  const { changes } = ctx;
  const watched = new WeakSet<object>();

  const senderOf = (event: IpcMainInvokeEvent): number => {
    const sender = event.sender;
    if (!watched.has(sender)) {
      watched.add(sender);
      const id = sender.id;
      sender.once('destroyed', () => changes.releaseSender(id));
    }
    return sender.id;
  };

  ipc.handleInvoke(InvokeChannel.ChangesList, ChangesListRequestSchema, (req) => changes.list(req));
  ipc.handleInvoke(InvokeChannel.ChangesDiff, ChangesDiffRequestSchema, (req, event) =>
    changes.diff(req, senderOf(event)),
  );
  ipc.handleInvoke(InvokeChannel.ChangesReveal, ChangesRevealRequestSchema, (req) => changes.reveal(req));
}
