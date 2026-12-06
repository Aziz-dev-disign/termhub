/**
 * Per-client output flow control (pure, Electron-free, unit-tested).
 *
 * Main counts the characters (UTF-16 code units, i.e. `string.length`) of
 * every `terminal:data` payload it sends to the renderer, including the
 * history prefill sent right after attach. The renderer acknowledges them
 * (`terminal:ack`) once xterm.js has processed them. When too much output is
 * in flight the PTY is paused, so a runaway producer (`cat` of a huge file,
 * `yes`) cannot flood the IPC channel or the renderer's memory: the tmux
 * client stops reading, tmux stops writing to it, and the pane's process is
 * throttled by tmux itself.
 *
 *   unacked >= highWatermark          -> target.pause()
 *   paused && unacked < lowWatermark  -> target.resume()
 *
 * The gap between the two watermarks (hysteresis) avoids pause/resume
 * flapping on every ack.
 */
export interface FlowControlTarget {
  pause(): void;
  resume(): void;
}

export interface FlowControlOptions {
  /** Unacknowledged chars at/above which the client is paused. */
  highWatermark: number;
  /** A paused client resumes once unacknowledged chars drop below this. */
  lowWatermark: number;
}

export const DEFAULT_FLOW_CONTROL_OPTIONS: FlowControlOptions = {
  highWatermark: 1_000_000,
  lowWatermark: 250_000,
};

export class FlowController {
  private unackedChars = 0;
  private isPaused = false;
  private disposed = false;

  constructor(
    private readonly target: FlowControlTarget,
    private readonly options: FlowControlOptions = DEFAULT_FLOW_CONTROL_OPTIONS,
  ) {
    if (!(options.lowWatermark >= 0 && options.lowWatermark < options.highWatermark)) {
      throw new RangeError('lowWatermark must be >= 0 and lower than highWatermark');
    }
  }

  get unacked(): number {
    return this.unackedChars;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  /** Records `chars` sent to the renderer. */
  onSent(chars: number): void {
    if (this.disposed || !(chars > 0)) return;
    this.unackedChars += chars;
    if (!this.isPaused && this.unackedChars >= this.options.highWatermark) {
      this.isPaused = true;
      this.target.pause();
    }
  }

  /** Records `chars` acknowledged by the renderer (clamped: never below 0). */
  onAck(chars: number): void {
    if (this.disposed || !(chars > 0)) return;
    this.unackedChars = Math.max(0, this.unackedChars - chars);
    if (this.isPaused && this.unackedChars < this.options.lowWatermark) {
      this.isPaused = false;
      this.target.resume();
    }
  }

  /**
   * Stops tracking. A paused target is resumed first: a PTY that is not read
   * may never observe its own exit / detach (the tmux client can block on a
   * full PTY buffer). Idempotent.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unackedChars = 0;
    if (this.isPaused) {
      this.isPaused = false;
      this.target.resume();
    }
  }
}
