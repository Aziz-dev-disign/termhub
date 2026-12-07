import type { z } from 'zod';
import {
  fail,
  MAX_IPC_PAYLOAD_DEPTH,
  MAX_IPC_PAYLOAD_NODES,
  ok,
  type IpcResult,
  type InvokeChannelName,
  type SendChannelName,
} from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import { toIpcFailure } from './error-mapping';

/**
 * Typed IPC registration helpers.
 *
 * Every channel registered through these helpers gets, in this order:
 * 1. sender validation (untrusted sender => FORBIDDEN_SENDER / ignored);
 * 2. structural bounds (depth / number of values, checked iteratively BEFORE
 *    Zod, whose recursion could overflow the stack on a hostile payload), then
 *    Zod `safeParse` of the payload (invalid, or a throwing validation =>
 *    VALIDATION_ERROR / ignored; logged without the payload);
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

export interface PayloadBounds {
  maxDepth: number;
  maxNodes: number;
}

const DEFAULT_PAYLOAD_BOUNDS: PayloadBounds = { maxDepth: MAX_IPC_PAYLOAD_DEPTH, maxNodes: MAX_IPC_PAYLOAD_NODES };

/**
 * Iterative (never recursive) walk of an untrusted IPC payload. Returns a
 * reason when it is nested deeper than `maxDepth` or holds more than
 * `maxNodes` values (cycles from structured clone are bounded by the node
 * count), else null. Primitives are depth 0.
 */
export function checkPayloadBounds(value: unknown, bounds: PayloadBounds = DEFAULT_PAYLOAD_BOUNDS): string | null {
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let nodes = 0;
  while (stack.length > 0) {
    const item = stack.pop() as { value: unknown; depth: number };
    nodes += 1;
    if (nodes > bounds.maxNodes) return 'Payload too large';
    if (item.value === null || typeof item.value !== 'object') continue;
    if (item.depth >= bounds.maxDepth) return 'Payload too deeply nested';
    const children: unknown[] = Array.isArray(item.value) ? item.value : Object.values(item.value);
    if (nodes + stack.length + children.length > bounds.maxNodes) return 'Payload too large';
    for (const child of children) stack.push({ value: child, depth: item.depth + 1 });
  }
  return null;
}

type ValidationOutcome = { ok: true; data: unknown } | { ok: false; message: string };

/**
 * Bounds check + Zod validation, never throwing: a throwing schema (e.g. a
 * stack overflow) becomes a generic validation failure. Logs never include
 * the payload.
 */
function validatePayload(schema: z.ZodType, value: unknown, channel: string, logger: Logger): ValidationOutcome {
  try {
    const bounded = checkPayloadBounds(value);
    if (bounded) return { ok: false, message: bounded };
    const parsed = schema.safeParse(value);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, message: formatIssues(parsed.error) };
  } catch (err) {
    logger.warn('payload validation threw', { channel, error: err instanceof Error ? err.name : typeof err });
    return { ok: false, message: 'Invalid payload' };
  }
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
        const validated = validatePayload(schema, args[0], channel, logger);
        if (!validated.ok) return fail('VALIDATION_ERROR', validated.message);
        input = validated.data;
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
      const validated = validatePayload(schema, args[0], channel, logger);
      if (!validated.ok) {
        logger.warn('ignored invalid message', { channel, issues: validated.message });
        return;
      }
      try {
        handler(validated.data, event);
      } catch (err) {
        logger.warn('message handler failed', { channel, error: describeError(err) });
      }
    });
  }

  return { handleInvoke, onSend } as IpcRegistrar<InvokeEvent, SendEvent>;
}
