/**
 * Coalesces PTY output chunks before they cross the IPC boundary, so that a
 * burst of output (e.g. `cat` of a huge file) produces a few large messages
 * instead of thousands of tiny ones.
 */
export interface DataBatcherOptions {
  /** Max delay before buffered data is flushed. */
  flushIntervalMs: number;
  /** Buffered size (UTF-16 code units) that triggers an immediate flush. */
  maxBufferedLength: number;
}

export const DEFAULT_BATCHER_OPTIONS: DataBatcherOptions = {
  flushIntervalMs: 8,
  maxBufferedLength: 256 * 1024,
};

export class DataBatcher {
  private chunks: string[] = [];
  private length = 0;
  private timer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(
    private readonly emit: (data: string) => void,
    private readonly options: DataBatcherOptions = DEFAULT_BATCHER_OPTIONS,
  ) {}

  push(data: string): void {
    if (this.disposed || data.length === 0) return;
    this.chunks.push(data);
    this.length += data.length;
    if (this.length >= this.options.maxBufferedLength) {
      this.flush();
    } else if (this.timer === null) {
      this.timer = setTimeout(() => this.flush(), this.options.flushIntervalMs);
    }
  }

  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.chunks.length === 0) return;
    const data = this.chunks.length === 1 ? (this.chunks[0] as string) : this.chunks.join('');
    this.chunks = [];
    this.length = 0;
    this.emit(data);
  }

  /** Flushes pending data then stops accepting more. */
  dispose(options: { flush: boolean }): void {
    if (this.disposed) return;
    if (options.flush) this.flush();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.chunks = [];
    this.length = 0;
    this.disposed = true;
  }
}
