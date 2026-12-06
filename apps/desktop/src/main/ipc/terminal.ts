import {
  AckRequestSchema,
  AttachRequestSchema,
  CreateSessionRequestSchema,
  DetachRequestSchema,
  InvokeChannel,
  KillSessionRequestSchema,
  ResizeRequestSchema,
  SendChannel,
  SessionInfoRequestSchema,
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

  // Owner-agnostic read of a managed session's live state.
  ipc.handleInvoke(InvokeChannel.TerminalGetSessionInfo, SessionInfoRequestSchema, (req) =>
    terminal.getSessionInfo(req.sessionName),
  );

  // Destructive: the schema requires `confirm: true` (the renderer must have
  // shown a confirmation). Non-managed names are refused by the schema and,
  // again, by the engine.
  ipc.handleInvoke(InvokeChannel.TerminalKillSession, KillSessionRequestSchema, async (req) => {
    await terminal.killSession(req.sessionName);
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

  // Flow control acks: unknown / foreign clients are ignored by the service.
  ipc.onSend(SendChannel.TerminalAck, AckRequestSchema, (req, event) => {
    terminal.ack(event.sender, req);
  });
}
