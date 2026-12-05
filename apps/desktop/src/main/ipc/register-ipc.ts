import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import {
  AttachRequestSchema,
  CreateSessionRequestSchema,
  DetachRequestSchema,
  InvokeChannel,
  ResizeRequestSchema,
  SendChannel,
  WriteRequestSchema,
  fail,
  ok,
  type IpcResult,
  type InvokeChannelName,
  type SendChannelName,
} from '@termhub/shared';
import { createLogger, describeError } from '../logger';
import type { SenderValidator } from '../security/sender';
import type { TerminalService } from '../services/terminal-service';
import { toIpcFailure } from './error-mapping';

const log = createLogger('ipc');

/** Summarises validation issues without echoing the (untrusted) input. */
function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('; ');
}

function handle<T>(
  validator: SenderValidator,
  channel: InvokeChannelName,
  run: (event: IpcMainInvokeEvent, payload: unknown) => Promise<IpcResult<T>>,
): void {
  ipcMain.handle(channel, async (event, payload: unknown): Promise<IpcResult<T>> => {
    if (!validator.isTrusted(event)) {
      log.warn('rejected invoke from untrusted sender', { channel });
      return fail('FORBIDDEN_SENDER', 'Sender is not allowed');
    }
    try {
      return await run(event, payload);
    } catch (err) {
      const result = toIpcFailure(err);
      if (!result.ok && result.error.code === 'INTERNAL_ERROR') {
        log.error('invoke handler failed', { channel, error: describeError(err) });
      }
      return result;
    }
  });
}

function handleValidated<S extends z.ZodType, T>(
  validator: SenderValidator,
  channel: InvokeChannelName,
  schema: S,
  run: (event: IpcMainInvokeEvent, input: z.infer<S>) => Promise<T>,
): void {
  handle<T>(validator, channel, async (event, payload) => {
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return fail('VALIDATION_ERROR', formatIssues(parsed.error));
    return ok(await run(event, parsed.data));
  });
}

function on<S extends z.ZodType>(
  validator: SenderValidator,
  channel: SendChannelName,
  schema: S,
  run: (event: IpcMainEvent, input: z.infer<S>) => void,
): void {
  ipcMain.on(channel, (event, payload: unknown) => {
    if (!validator.isTrusted(event)) {
      log.warn('ignored message from untrusted sender', { channel });
      return;
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      log.warn('ignored invalid message', { channel, issues: formatIssues(parsed.error) });
      return;
    }
    try {
      run(event, parsed.data);
    } catch (err) {
      log.warn('message handler failed', { channel, error: describeError(err) });
    }
  });
}

/** Registers every channel of the Phase 0 contract. Call once. */
export function registerIpcHandlers(validator: SenderValidator, terminal: TerminalService): void {
  handle(validator, InvokeChannel.SystemGetInfo, async () => ok(await terminal.getSystemInfo()));

  handle(validator, InvokeChannel.TerminalListSessions, async () => ok(await terminal.listSessions()));

  handleValidated(validator, InvokeChannel.TerminalCreateSession, CreateSessionRequestSchema, (_event, req) =>
    terminal.createSession(req),
  );

  handleValidated(validator, InvokeChannel.TerminalAttach, AttachRequestSchema, (event, req) =>
    terminal.attach(event.sender, req),
  );

  handleValidated(validator, InvokeChannel.TerminalDetach, DetachRequestSchema, async (event, req) => {
    await terminal.detach(event.sender, req.clientId);
    return undefined;
  });

  on(validator, SendChannel.TerminalWrite, WriteRequestSchema, (event, req) => {
    try {
      terminal.write(event.sender, req);
    } catch (err) {
      terminal.reportError(event.sender, req.clientId, describeFailure(err));
    }
  });

  on(validator, SendChannel.TerminalResize, ResizeRequestSchema, (event, req) => {
    try {
      terminal.resize(event.sender, req);
    } catch (err) {
      terminal.reportError(event.sender, req.clientId, describeFailure(err));
    }
  });
}

function describeFailure(err: unknown): string {
  const result = toIpcFailure(err);
  return result.ok ? 'Unknown error' : result.error.message;
}
