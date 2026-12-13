import {
  EventChannel,
  InvokeChannel,
  SkillsEntryRequestSchema,
  SkillsListRequestSchema,
  SkillsWatchRequestSchema,
  type SkillsInvalidatedEvent,
} from '@termhub/shared';
import type { IpcMainInvokeEvent } from 'electron';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Agent Intelligence phase 2: READ-ONLY Skills Explorer. Requests carry ids
 * only (strict schemas: never a path). A read is cancelled by a newer read of
 * the same window (webContents id); a window's watchers and read are released
 * when it goes away. `skills:invalidated` is sent to the watching window only.
 */
export function registerSkillsHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'skills'>): void {
  const { skills } = ctx;
  const watched = new WeakSet<object>();

  const senderOf = (event: IpcMainInvokeEvent): number => {
    const sender = event.sender;
    if (!watched.has(sender)) {
      watched.add(sender);
      const id = sender.id;
      sender.once('destroyed', () => skills.releaseSender(id));
    }
    return sender.id;
  };

  ipc.handleInvoke(InvokeChannel.SkillsList, SkillsListRequestSchema, (req) => skills.list(req));
  ipc.handleInvoke(InvokeChannel.SkillsRead, SkillsEntryRequestSchema, (req, event) =>
    skills.read(req, senderOf(event)),
  );
  ipc.handleInvoke(InvokeChannel.SkillsReveal, SkillsEntryRequestSchema, (req) => skills.reveal(req));
  ipc.handleInvoke(InvokeChannel.SkillsWatch, SkillsWatchRequestSchema, (req, event) => {
    const sender = event.sender;
    const send = (payload: SkillsInvalidatedEvent): void => {
      if (!sender.isDestroyed()) sender.send(EventChannel.SkillsInvalidated, payload);
    };
    return skills.watch(req, senderOf(event), send);
  });
}
