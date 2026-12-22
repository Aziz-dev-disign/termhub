import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants as osConstants, homedir } from 'node:os';
import { StringDecoder } from 'node:string_decoder';
import { SNAPSHOT_BLOCKS, buildAttachSequence, parsePaneState, snapshotCommand } from './attach-state';
import {
  ControlModeParser,
  buildSendKeysCommands,
  dropDuplicateTerminalReplies,
  type ControlBlock,
} from './control-protocol';
import type { TmuxRunner } from './tmux-cli';
import type { ClientExit, Disposable, TerminalClient, TerminalSize } from './types';
import { assertValidSize } from './validation';

const GRACEFUL_DETACH_TIMEOUT_MS = 1_500;
const EOF_TIMEOUT_MS = 1_000;
const SIGTERM_TIMEOUT_MS = 1_000;
const SIGKILL_TIMEOUT_MS = 2_000;
/**
 * Output kept while nobody listens yet. Above this, reading from tmux stops
 * (backpressure) instead of dropping anything.
 */
const MAX_PENDING_BYTES = 1024 * 1024;

export interface ControlClientOptions {
  runner: TmuxRunner;
  sessionName: string;
  size: TerminalSize;
  includeHistory: boolean;
  historyLines: number;
  /** Called exactly once when the control client process is gone. */
  onGone: (client: ControlModeClient) => void;
}

type Expectation = { remaining: number; blocks: ControlBlock[]; done?: (blocks: ControlBlock[]) => void };

/**
 * One visual terminal = one `tmux -C attach-session -t =<session>` process
 * (control mode). The stream delivered by onData is the pane's exact output
 * (lossless), preceded by an attach-time reconstruction of history, screen and
 * modes. Ending this process only drops a tmux client; the session is untouched.
 */
export class ControlModeClient implements TerminalClient {
  readonly id: string = randomUUID();
  readonly sessionName: string;
  readonly pid: number;

  private readonly runner: TmuxRunner;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly parser: ControlModeParser;
  private readonly decoder = new StringDecoder('utf8');
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(exit: ClientExit) => void>();
  private readonly expectations: Expectation[] = [];
  private pending: string[] = [];
  private pendingBytes = 0;
  private hasListened = false;
  /** Input received before the pane id is known (sent right after the snapshot). */
  private queuedInput: string[] | null = [];
  private paneId: string | null = null;
  private synced = false;
  private userPaused = false;
  private internalPaused = false;
  private processGone = false;
  private exitReason: string | null = null;
  private exitInfo: ClientExit | null = null;
  private readonly exited: Promise<ClientExit>;
  private resolveExited: (exit: ClientExit) => void = () => undefined;
  private detachPromise: Promise<void> | null = null;

  constructor(private readonly options: ControlClientOptions) {
    assertValidSize(options.size);
    this.runner = options.runner;
    this.sessionName = options.sessionName;
    this.exited = new Promise<ClientExit>((resolve) => {
      this.resolveExited = resolve;
    });
    this.parser = new ControlModeParser({
      onOutput: (paneId, data) => this.handleOutput(paneId, data),
      onBlock: (block) => this.handleBlock(block),
      onExit: (reason) => {
        this.exitReason = reason;
      },
    });

    const spec = options.runner.spawnSpec(['-C', 'attach-session', '-t', `=${options.sessionName}`]);
    this.child = spawn(spec.file, spec.args, {
      cwd: homedir(),
      env: spec.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.pid = this.child.pid ?? -1;
    // The attach-session command itself produces the first block.
    this.expectations.push({ remaining: 1, blocks: [] });

    this.child.stdout.on('data', (chunk: Buffer) => this.parser.feed(chunk));
    this.child.stderr.resume(); // never let stderr fill up
    this.child.stdin.on('error', () => undefined); // EPIPE after exit
    this.child.on('error', () => this.onProcessGone(-1, null));
    // 'close' fires after the process exited AND stdout was fully read, so no
    // output is lost (if paused, it waits for resume()).
    this.child.on('close', (code, signal) => this.onProcessGone(code ?? -1, signal));

    this.send(`refresh-client -C ${options.size.cols}x${options.size.rows}`);
    const historyLines = options.includeHistory ? options.historyLines : 1;
    this.send(snapshotCommand(`=${options.sessionName}:`, historyLines), SNAPSHOT_BLOCKS, (blocks) =>
      this.handleSnapshot(blocks),
    );
  }

  get isAlive(): boolean {
    return !this.processGone;
  }

  write(data: string): void {
    if (this.processGone || data.length === 0) return;
    const input = dropDuplicateTerminalReplies(data);
    if (input.length === 0) return;
    if (this.queuedInput) {
      this.queuedInput.push(input);
      return;
    }
    this.sendInput(input);
  }

  resize(size: TerminalSize): void {
    assertValidSize(size);
    if (this.processGone) return;
    this.send(`refresh-client -C ${size.cols}x${size.rows}`);
  }

  pause(): void {
    if (this.userPaused) return;
    this.userPaused = true;
    this.applyFlow();
  }

  resume(): void {
    if (!this.userPaused) return;
    this.userPaused = false;
    this.applyFlow();
  }

  onData(listener: (data: string) => void): Disposable {
    this.dataListeners.add(listener);
    if (!this.hasListened) {
      this.hasListened = true;
      const pending = this.pending;
      this.pending = [];
      this.pendingBytes = 0;
      if (pending.length > 0) {
        // Asynchronous so registration never re-enters the caller; microtasks
        // run before any further stdout event, so ordering is preserved.
        queueMicrotask(() => {
          for (const chunk of pending) this.emit(chunk);
          this.internalPaused = false;
          this.applyFlow();
        });
      }
    }
    return once(() => this.dataListeners.delete(listener));
  }

  onExit(listener: (exit: ClientExit) => void): Disposable {
    const exit = this.exitInfo;
    if (exit) {
      let disposed = false;
      queueMicrotask(() => {
        if (!disposed) listener(exit);
      });
      return once(() => {
        disposed = true;
      });
    }
    this.exitListeners.add(listener);
    return once(() => this.exitListeners.delete(listener));
  }

  detach(): Promise<void> {
    this.detachPromise ??= this.performDetach();
    return this.detachPromise;
  }

  /** Reason given by tmux in `%exit` (e.g. "detached", "too far behind"), if any. */
  get lastExitReason(): string | null {
    return this.exitReason;
  }

  // --- protocol ---------------------------------------------------------------

  /** Writes one command line; `blocks` = number of commands in it. Order = stdin order. */
  private send(line: string, blocks = 1, done?: (blocks: ControlBlock[]) => void): void {
    if (this.processGone || !this.child.stdin.writable) return;
    this.expectations.push({ remaining: blocks, blocks: [], done });
    this.child.stdin.write(`${line}\n`);
  }

  private sendInput(input: string): void {
    const target = this.paneId ?? `=${this.sessionName}:`;
    for (const command of buildSendKeysCommands(target, Buffer.from(input, 'utf8'))) this.send(command);
  }

  private handleBlock(block: ControlBlock): void {
    const expectation = this.expectations[0];
    if (!expectation) return; // unsolicited block: ignore
    expectation.blocks.push(block);
    expectation.remaining--;
    if (expectation.remaining > 0) return;
    this.expectations.shift();
    expectation.done?.(expectation.blocks);
  }

  private handleSnapshot(blocks: ControlBlock[]): void {
    const [stateBlock, history, visible, savedNormal, pending] = blocks;
    let sequence = '';
    try {
      if (!stateBlock || stateBlock.error) throw new Error(stateBlock?.text ?? 'no state');
      const state = parsePaneState(stateBlock.text);
      this.paneId = state.pane_id;
      sequence = buildAttachSequence(
        {
          state,
          history: history && !history.error ? history.text : '',
          visible: visible && !visible.error ? visible.text : '',
          savedNormal: savedNormal && !savedNormal.error ? savedNormal.text : '',
          pendingEscapes: pending && !pending.error ? pending.text : '',
        },
        { includeHistory: this.options.includeHistory, rows: this.options.size.rows },
      );
    } catch {
      // Session vanished meanwhile: the process exits and onExit reports it.
    }
    this.synced = true;
    if (sequence) this.emit(sequence);
    const queued = this.queuedInput ?? [];
    this.queuedInput = null;
    for (const input of queued) this.sendInput(input);
  }

  private handleOutput(paneId: string, data: Buffer): void {
    // Before the snapshot, output is already contained in it.
    if (!this.synced || paneId !== this.paneId) return;
    const text = this.decoder.write(data);
    if (text.length > 0) this.emit(text);
  }

  private emit(data: string): void {
    if (!this.hasListened) {
      this.pending.push(data);
      this.pendingBytes += data.length;
      if (this.pendingBytes > MAX_PENDING_BYTES && !this.internalPaused) {
        this.internalPaused = true;
        this.applyFlow();
      }
      return;
    }
    for (const listener of [...this.dataListeners]) listener(data);
  }

  private applyFlow(): void {
    if (this.processGone) return;
    // Backpressure: tmux keeps (in server memory) whatever this client did not
    // read; nothing is dropped. See the Phase 3 report for measurements.
    if (this.userPaused || this.internalPaused) this.child.stdout.pause();
    else this.child.stdout.resume();
  }

  private onProcessGone(code: number, signal: NodeJS.Signals | null): void {
    if (this.processGone) return;
    this.processGone = true;
    const tail = this.decoder.end();
    if (tail.length > 0 && this.synced) this.emit(tail);
    this.options.onGone(this);
    void this.sessionExists().then((sessionAlive) => {
      const exit: ClientExit = {
        exitCode: code,
        signal: signal ? (osConstants.signals[signal] ?? null) : null,
        sessionAlive,
      };
      this.exitInfo = exit;
      this.resolveExited(exit);
      for (const listener of [...this.exitListeners]) listener(exit);
      this.exitListeners.clear();
      this.dataListeners.clear();
    });
  }

  private async sessionExists(): Promise<boolean> {
    try {
      await this.runner.run(['has-session', '-t', `=${this.sessionName}`]);
      return true;
    } catch {
      return false;
    }
  }

  private async performDetach(): Promise<void> {
    if (this.processGone) {
      await this.exited;
      return;
    }
    // Let buffered output drain so 'close' can fire.
    this.userPaused = false;
    this.internalPaused = false;
    this.hasListened = true;
    this.applyFlow();

    // 1. Graceful: detach-client on the control channel detaches THIS client.
    this.send('detach-client');
    if (await this.waitForExit(GRACEFUL_DETACH_TIMEOUT_MS)) return;
    // 2. EOF on stdin makes a control client exit.
    this.child.stdin.end();
    if (await this.waitForExit(EOF_TIMEOUT_MS)) return;
    // 3. Signals (the server only loses a client either way). Node reaps the child.
    this.signal('SIGTERM');
    if (await this.waitForExit(SIGTERM_TIMEOUT_MS)) return;
    this.signal('SIGKILL');
    await this.waitForExit(SIGKILL_TIMEOUT_MS);
  }

  private signal(signal: 'SIGTERM' | 'SIGKILL'): void {
    if (this.processGone) return;
    try {
      this.child.kill(signal);
    } catch {
      // already gone
    }
  }

  private async waitForExit(timeoutMs: number): Promise<boolean> {
    if (this.exitInfo) return true;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const result = await Promise.race([this.exited.then(() => true as const), timeout]);
    clearTimeout(timer);
    return result;
  }
}

function once(fn: () => void): Disposable {
  let done = false;
  return {
    dispose() {
      if (done) return;
      done = true;
      fn();
    },
  };
}
