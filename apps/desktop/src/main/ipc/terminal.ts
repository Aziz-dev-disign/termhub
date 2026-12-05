import {
  AttachRequestSchema,
  CreateSessionRequestSchema,
  DetachRequestSchema,
  InvokeChannel,
  ResizeRequestSchema,
  SendChannel,
  WriteRequestSchema,
} from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import { toUserMessage } from './error-mapping';
import type { MainIpcRegistrar } from './index';

export function registerTerminalHandlers(ipc: MainIpcRegistrar, ctx: AppContext): void {
  const { terminal } = ctx;

  ipc.handleInvoke(InvokeChannel.TerminalListSessions, null, () => terminal.listSessions());

  ipc.handleInvoke(InvokeChannel.TerminalCreateSession, CreateSessionRequestSchema, (req) =>
    terminal.createSession(req),
  );

  ipc.handleInvoke(InvokeChannel.TerminalAttach, AttachRequestSchema, (req, event) =>
    terminal.attach(event.sender, req),
  );

  ipc.handleInvoke(InvokeChannel.TerminalDetach, DetachRequestSchema, async (req, event) => {
    await terminal.detach(event.sender, req.clientId);
    return undefined;
  });

  // Fire-and-forget channels have no response: failures are reported to the
  // renderer through the `terminal:error` event.
  ipc.onSend(SendChannel.TerminalWrite, WriteRequestSchema, (req, event) => {
    try {
      terminal.write(event.sender, req);
    } catch (err) {
      terminal.reportError(event.sender, req.clientId, toUserMessage(err));
    }
  });

  ipc.onSend(SendChannel.TerminalResize, ResizeRequestSchema, (req, event) => {
    try {
      terminal.resize(event.sender, req);
    } catch (err) {
      terminal.reportError(event.sender, req.clientId, toUserMessage(err));
    }
  });
}
