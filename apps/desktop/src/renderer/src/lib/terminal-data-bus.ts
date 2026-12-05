import type { TermHubApi, Unsubscribe } from '@termhub/shared';

/**
 * Single `terminal:data` listener that routes output to the TerminalView
 * owning a clientId.
 *
 * Why: tmux emits its first full-screen redraw right after `attach`
 * resolves, often before React has mounted the TerminalView for the new
 * client. Output for a client without a sink is buffered (bounded) and
 * flushed when the view subscribes, so the initial screen is never lost.
 */

type Sink = (data: string) => void;

/** Upper bound for buffered output across all clients (UTF-16 code units). */
const MAX_PENDING_TOTAL = 4 * 1024 * 1024;

const sinks = new Map<string, Sink>();
const pending = new Map<string, string[]>();
let pendingTotal = 0;
let busUnsubscribe: Unsubscribe | null = null;

function bufferData(clientId: string, data: string): void {
  let chunks = pending.get(clientId);
  if (!chunks) {
    chunks = [];
    pending.set(clientId, chunks);
  }
  chunks.push(data);
  pendingTotal += data.length;

  // Drop the oldest chunks (any client) when over budget.
  while (pendingTotal > MAX_PENDING_TOTAL) {
    const first = pending.entries().next();
    if (first.done) break;
    const [oldestId, oldestChunks] = first.value;
    const dropped = oldestChunks.shift();
    if (dropped !== undefined) pendingTotal -= dropped.length;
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
  if (!busUnsubscribe) {
    busUnsubscribe = api.terminal.onData(({ clientId, data }) => {
      const sink = sinks.get(clientId);
      if (sink) sink(data);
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
  sinks.set(clientId, sink);
  queueMicrotask(() => {
    if (sinks.get(clientId) !== sink) return;
    for (const chunk of takePending(clientId)) sink(chunk);
  });
  return () => {
    if (sinks.get(clientId) === sink) sinks.delete(clientId);
  };
}

/** Forgets any buffered output for a client that is gone (detached/exited). */
export function discardTerminalData(clientId: string): void {
  takePending(clientId);
}
