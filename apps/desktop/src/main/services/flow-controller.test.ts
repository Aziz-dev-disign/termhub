import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FLOW_CONTROL_OPTIONS, FlowController } from './flow-controller';

function setup(options = { highWatermark: 100, lowWatermark: 25 }) {
  const target = { pause: vi.fn(), resume: vi.fn() };
  return { target, flow: new FlowController(target, options) };
}

describe('FlowController', () => {
  it('uses 1,000,000 / 250,000 chars as default watermarks', () => {
    expect(DEFAULT_FLOW_CONTROL_OPTIONS).toEqual({ highWatermark: 1_000_000, lowWatermark: 250_000 });
  });

  it('pauses once unacknowledged chars reach the high watermark, only once', () => {
    const { target, flow } = setup();
    flow.onSent(60);
    expect(target.pause).not.toHaveBeenCalled();
    flow.onSent(40);
    expect(target.pause).toHaveBeenCalledTimes(1);
    expect(flow.paused).toBe(true);
    flow.onSent(500);
    expect(target.pause).toHaveBeenCalledTimes(1);
    expect(flow.unacked).toBe(600);
  });

  it('resumes only when a paused client drops below the low watermark (hysteresis)', () => {
    const { target, flow } = setup();
    flow.onSent(120);
    flow.onAck(50); // 70: between watermarks, still paused
    expect(target.resume).not.toHaveBeenCalled();
    flow.onAck(45); // 25: not strictly below low
    expect(target.resume).not.toHaveBeenCalled();
    flow.onAck(1); // 24
    expect(target.resume).toHaveBeenCalledTimes(1);
    expect(flow.paused).toBe(false);
    flow.onAck(10);
    expect(target.resume).toHaveBeenCalledTimes(1);
  });

  it('never resumes a client that was not paused', () => {
    const { target, flow } = setup();
    flow.onSent(50);
    flow.onAck(50);
    expect(target.resume).not.toHaveBeenCalled();
  });

  it('clamps acknowledgements at zero (over-ack cannot create credit)', () => {
    const { target, flow } = setup();
    flow.onSent(10);
    flow.onAck(1_000_000);
    expect(flow.unacked).toBe(0);
    flow.onSent(99);
    expect(target.pause).not.toHaveBeenCalled();
    flow.onSent(1);
    expect(target.pause).toHaveBeenCalledTimes(1);
  });

  it('ignores non-positive or non-finite amounts', () => {
    const { flow } = setup();
    flow.onSent(0);
    flow.onSent(-5);
    flow.onSent(Number.NaN);
    expect(flow.unacked).toBe(0);
    flow.onSent(10);
    flow.onAck(-3);
    flow.onAck(Number.NaN);
    expect(flow.unacked).toBe(10);
  });

  it('resumes a paused target on dispose, then ignores everything', () => {
    const { target, flow } = setup();
    flow.onSent(200);
    flow.dispose();
    expect(target.resume).toHaveBeenCalledTimes(1);
    flow.dispose();
    flow.onSent(1000);
    flow.onAck(1000);
    expect(target.pause).toHaveBeenCalledTimes(1);
    expect(target.resume).toHaveBeenCalledTimes(1);
    expect(flow.unacked).toBe(0);
  });

  it('does not resume on dispose when not paused', () => {
    const { target, flow } = setup();
    flow.onSent(10);
    flow.dispose();
    expect(target.resume).not.toHaveBeenCalled();
  });

  it('rejects inconsistent watermarks', () => {
    const target = { pause: vi.fn(), resume: vi.fn() };
    expect(() => new FlowController(target, { highWatermark: 10, lowWatermark: 10 })).toThrow(RangeError);
    expect(() => new FlowController(target, { highWatermark: 10, lowWatermark: -1 })).toThrow(RangeError);
  });
});
