import type { TermHubApi, Unsubscribe } from '@termhub/shared';

/**
 * Single `terminal:data` listener that routes output to the TerminalView
 * owning a clientId, and acknowledges processed output (flow control).
 *
 * Why buffering: tmux emits its first full-screen redraw (and the history
 * prefill) right after `attach` resolves, often before React has mounted the
 * TerminalView for the new client. Output for a client without a sink is
 * buffered (bounded) and flushed when the view subscribes, so the initial
 * screen is never lost.
 *
 * Flow control: Main pauses the PTY when too many bytes are unacknowledged.
 * The sink calls `onProcessed` once xterm has parsed a chunk
 * (`term.write(data, onProcessed)`); processed lengths are accumulated per
 * client and sent with `terminal.ack` when >= ACK_THRESHOLD or after
 * ACK_DELAY_MS, never one IPC per tiny chunk. Ack bytes = `data.length`
 * (UTF-16 code units), as the contract specifies.
 */

/** Renders `data`; must call `onProcessed` exactly once when it is processed. */
export type Sink = (data: string, onProcessed: () => void) => void;

/** Upper bound for buffered output across all clients (UTF-16 code units). */
const MAX_PENDING_TOTAL = 4 * 1024 * 1024;
const ACK_THRESHOLD = 64 * 1024;
const ACK_DELAY_MS = 50;
/** Contract max for a single ack. */
const MAX_ACK_BYTES = 64 * 1024 * 1024;

interface Subscription {
  sink: Sink;
  /** Bytes handed to the sink whose `onProcessed` has not fired yet. */
  inflight: number;
  closed: boolean;
}

const subscriptions = new Map<string, Subscription>();
const pending = new Map<string, string[]>();
let pendingTotal = 0;
let busUnsubscribe: Unsubscribe | null = null;
let busApi: TermHubApi | null = null;

const ackAccumulated = new Map<string, number>();
const ackTimers = new Map<string, ReturnType<typeof setTimeout>>();

function flushAck(clientId: string): void {
  const timer = ackTimers.get(clientId);
  if (timer !== undefined) clearTimeout(timer);
  ackTimers.delete(clientId);
  let bytes = ackAccumulated.get(clientId) ?? 0;
  ackAccumulated.delete(clientId);
  while (bytes > 0 && busApi) {
    const chunk = Math.min(bytes, MAX_ACK_BYTES);
    busApi.terminal.ack({ clientId, bytes: chunk });
    bytes -= chunk;
  }
}

function recordProcessed(clientId: string, bytes: number): void {
  if (bytes <= 0) return;
  const total = (ackAccumulated.get(clientId) ?? 0) + bytes;
  ackAccumulated.set(clientId, total);
  if (total >= ACK_THRESHOLD) {
    flushAck(clientId);
    return;
  }
  if (!ackTimers.has(clientId)) {
    ackTimers.set(
      clientId,
      setTimeout(() => flushAck(clientId), ACK_DELAY_MS),
    );
  }
}

function forgetAcks(clientId: string): void {
  const timer = ackTimers.get(clientId);
  if (timer !== undefined) clearTimeout(timer);
  ackTimers.delete(clientId);
  ackAccumulated.delete(clientId);
}

function deliver(clientId: string, sub: Subscription, data: string): void {
  const bytes = data.length;
  sub.inflight += bytes;
  let done = false;
  sub.sink(data, () => {
    if (done || sub.closed) return;
    done = true;
    sub.inflight -= bytes;
    recordProcessed(clientId, bytes);
  });
}

function bufferData(clientId: string, data: string): void {
  let chunks = pending.get(clientId);
  if (!chunks) {
    chunks = [];
    pending.set(clientId, chunks);
  }
  chunks.push(data);
  pendingTotal += data.length;

  // Drop the oldest chunks (any client) when over budget. Dropped bytes are
  // acknowledged anyway, otherwise Main would keep that PTY paused forever.
  while (pendingTotal > MAX_PENDING_TOTAL) {
    const first = pending.entries().next();
    if (first.done) break;
    const [oldestId, oldestChunks] = first.value;
    const dropped = oldestChunks.shift();
    if (dropped !== undefined) {
      pendingTotal -= dropped.length;
      recordProcessed(oldestId, dropped.length);
    }
    if (oldestChunks.length === 0) pending.delete(oldestId);
  }
}

function takePending(clientId: string): string[] {
  const chunks = pending.get(clientId) ?? [];
  pending.delete(clientId);
  for (const chunk of chunks) pendingTotal -= chunk.length;
  return chunks;
}

/** Starts the bus (idempotent). Returns a function that stops it. */
export function startTerminalDataBus(api: TermHubApi): Unsubscribe {
  busApi = api;
  if (!busUnsubscribe) {
    busUnsubscribe = api.terminal.onData(({ clientId, data }) => {
      const sub = subscriptions.get(clientId);
      if (sub) deliver(clientId, sub, data);
      else bufferData(clientId, data);
    });
  }
  return () => {
    busUnsubscribe?.();
    busUnsubscribe = null;
  };
}

/**
 * Routes a client's output to `sink`. Buffered output is flushed on a
 * microtask so that a synchronous mount/unmount/remount (React StrictMode)
 * delivers it to the surviving sink only.
 */
export function subscribeTerminalData(clientId: string, sink: Sink): Unsubscribe {
  const sub: Subscription = { sink, inflight: 0, closed: false };
  subscriptions.set(clientId, sub);
  queueMicrotask(() => {
    if (subscriptions.get(clientId) !== sub) return;
    for (const chunk of takePending(clientId)) deliver(clientId, sub, chunk);
  });
  return () => {
    if (subscriptions.get(clientId) === sub) subscriptions.delete(clientId);
    // A disposed xterm never runs its write callbacks: acknowledge what it
    // still owed so a client that stays attached is not left paused.
    sub.closed = true;
    if (sub.inflight > 0) {
      recordProcessed(clientId, sub.inflight);
      sub.inflight = 0;
    }
  };
}

/** Forgets any buffered output and pending acks for a client that is gone (detached/exited). */
export function discardTerminalData(clientId: string): void {
  takePending(clientId);
  forgetAcks(clientId);
}
