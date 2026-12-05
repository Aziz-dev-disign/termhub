import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataBatcher } from './data-batcher';

describe('DataBatcher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const options = { flushIntervalMs: 8, maxBufferedLength: 10 };

  it('coalesces chunks until the flush interval elapses', () => {
    const emit = vi.fn();
    const batcher = new DataBatcher(emit, options);
    batcher.push('ab');
    batcher.push('cd');
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(8);
    expect(emit).toHaveBeenCalledExactlyOnceWith('abcd');
  });

  it('flushes immediately when the buffer reaches the size limit', () => {
    const emit = vi.fn();
    const batcher = new DataBatcher(emit, options);
    batcher.push('12345');
    batcher.push('67890');
    expect(emit).toHaveBeenCalledExactlyOnceWith('1234567890');
    vi.advanceTimersByTime(100);
    expect(emit).toHaveBeenCalledOnce();
  });

  it('ignores empty chunks', () => {
    const emit = vi.fn();
    const batcher = new DataBatcher(emit, options);
    batcher.push('');
    vi.advanceTimersByTime(100);
    expect(emit).not.toHaveBeenCalled();
  });

  it('dispose({flush:true}) emits pending data then drops later pushes', () => {
    const emit = vi.fn();
    const batcher = new DataBatcher(emit, options);
    batcher.push('x');
    batcher.dispose({ flush: true });
    batcher.push('y');
    vi.advanceTimersByTime(100);
    expect(emit).toHaveBeenCalledExactlyOnceWith('x');
  });

  it('dispose({flush:false}) discards pending data', () => {
    const emit = vi.fn();
    const batcher = new DataBatcher(emit, options);
    batcher.push('x');
    batcher.dispose({ flush: false });
    vi.advanceTimersByTime(100);
    expect(emit).not.toHaveBeenCalled();
  });
});
