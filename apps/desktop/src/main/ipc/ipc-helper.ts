import type { z } from 'zod';
import { fail, ok, type IpcResult, type InvokeChannelName, type SendChannelName } from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import { toIpcFailure } from './error-mapping';

/**
 * Typed IPC registration helpers.
 *
 * Every channel registered through these helpers gets, in this order:
 * 1. sender validation (untrusted sender => FORBIDDEN_SENDER / ignored);
 * 2. Zod `safeParse` of the payload (invalid => VALIDATION_ERROR / ignored);
 * 3. the handler, whose thrown errors are mapped to an `IpcResult` failure by
 *    `toIpcFailure` (stack traces never cross the process boundary).
 *
 * This module never imports 'electron': the Electron `ipcMain` object is
 * injected through the minimal `IpcMainLike` interface so that the helpers
 * can be unit-tested with fakes.
 */

/** The subset of Electron's `ipcMain` used by the helpers. */
export interface IpcMainLike<InvokeEvent, SendEvent> {
  handle(channel: string, listener: (event: InvokeEvent, ...args: unknown[]) => unknown): void;
  on(channel: string, listener: (event: SendEvent, ...args: unknown[]) => void): void;
}

export interface IpcRegistrarOptions<InvokeEvent, SendEvent> {
  ipcMain: IpcMainLike<InvokeEvent, SendEvent>;
  /** Sender check (see SenderValidator). Called before anything else. */
  isTrustedSender: (event: InvokeEvent | SendEvent) => boolean;
  logger: Logger;
}

export type InvokeHandler<Input, Output, InvokeEvent> = (
  input: Input,
  event: InvokeEvent,
) => Output | Promise<Output>;

export type SendHandler<Input, SendEvent> = (input: Input, event: SendEvent) => void;

export interface IpcRegistrar<InvokeEvent, SendEvent> {
  /**
   * Registers a request/response channel. The handler returns plain data,
   * wrapped into `ok(data)`; a thrown error becomes a typed failure.
   * Pass `null` as schema for channels without payload (input is `undefined`).
   */
  handleInvoke<S extends z.ZodType, Output>(
    channel: InvokeChannelName,
    schema: S,
    handler: InvokeHandler<z.infer<S>, Output, InvokeEvent>,
  ): void;
  handleInvoke<Output>(
    channel: InvokeChannelName,
    schema: null,
    handler: InvokeHandler<undefined, Output, InvokeEvent>,
  ): void;

  /**
   * Registers a fire-and-forget channel. Untrusted or invalid messages are
   * dropped (and logged without echoing their content).
   */
  onSend<S extends z.ZodType>(channel: SendChannelName, schema: S, handler: SendHandler<z.infer<S>, SendEvent>): void;
}

/** Summarises validation issues without echoing the (untrusted) input. */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('; ');
}

export function createIpcRegistrar<InvokeEvent, SendEvent>(
  options: IpcRegistrarOptions<InvokeEvent, SendEvent>,
): IpcRegistrar<InvokeEvent, SendEvent> {
  const { ipcMain, isTrustedSender, logger } = options;

  const isTrusted = (event: InvokeEvent | SendEvent): boolean => {
    try {
      return isTrustedSender(event);
    } catch {
      // A failing check must never be interpreted as "trusted".
      return false;
    }
  };

  function handleInvoke(
    channel: InvokeChannelName,
    schema: z.ZodType | null,
    handler: InvokeHandler<unknown, unknown, InvokeEvent>,
  ): void {
    ipcMain.handle(channel, async (event, ...args): Promise<IpcResult<unknown>> => {
      if (!isTrusted(event)) {
        logger.warn('rejected invoke from untrusted sender', { channel });
        return fail('FORBIDDEN_SENDER', 'Sender is not allowed');
      }
      let input: unknown = undefined;
      if (schema) {
        const parsed = schema.safeParse(args[0]);
        if (!parsed.success) return fail('VALIDATION_ERROR', formatIssues(parsed.error));
        input = parsed.data;
      }
      try {
        return ok(await handler(input, event));
      } catch (err) {
        const result = toIpcFailure(err);
        if (!result.ok && result.error.code === 'INTERNAL_ERROR') {
          logger.error('invoke handler failed', { channel, error: describeError(err) });
        }
        return result;
      }
    });
  }

  function onSend(
    channel: SendChannelName,
    schema: z.ZodType,
    handler: SendHandler<unknown, SendEvent>,
  ): void {
    ipcMain.on(channel, (event, ...args) => {
      if (!isTrusted(event)) {
        logger.warn('ignored message from untrusted sender', { channel });
        return;
      }
      const parsed = schema.safeParse(args[0]);
      if (!parsed.success) {
        logger.warn('ignored invalid message', { channel, issues: formatIssues(parsed.error) });
        return;
      }
      try {
        handler(parsed.data, event);
      } catch (err) {
        logger.warn('message handler failed', { channel, error: describeError(err) });
      }
    });
  }

  return { handleInvoke, onSend } as IpcRegistrar<InvokeEvent, SendEvent>;
}
