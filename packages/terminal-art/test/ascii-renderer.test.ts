import { describe, expect, it } from 'vitest';
import { ASCII_CLASSIC_RAMP, renderAsciiClassic } from '../src/ascii-renderer';
import type { LuminanceGrid } from '../src/image-processor';

describe('renderAsciiClassic', () => {
  it('maps luminance 0 to the ramp\'s first character and 1 to its last', () => {
    const grid: LuminanceGrid = { columns: 2, rows: 1, values: [0, 1] };
    const [line] = renderAsciiClassic(grid);
    expect(line).toBe(`${ASCII_CLASSIC_RAMP.at(0)}${ASCII_CLASSIC_RAMP.at(-1)}`);
  });

  it('produces exactly `rows` lines of exactly `columns` characters', () => {
    const grid: LuminanceGrid = { columns: 3, rows: 2, values: [0, 0.5, 1, 1, 0.5, 0] };
    const lines = renderAsciiClassic(grid);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toHaveLength(3);
  });

  it('accepts a custom ramp', () => {
    const grid: LuminanceGrid = { columns: 1, rows: 1, values: [1] };
    expect(renderAsciiClassic(grid, 'ab')).toEqual(['b']);
  });

  it('rejects an empty ramp', () => {
    const grid: LuminanceGrid = { columns: 1, rows: 1, values: [0] };
    expect(() => renderAsciiClassic(grid, '')).toThrow(RangeError);
  });

  it('clamps an out-of-range luminance instead of indexing out of bounds', () => {
    const grid: LuminanceGrid = { columns: 2, rows: 1, values: [-1, 2] };
    const [line] = renderAsciiClassic(grid, 'ab');
    expect(line).toBe('ab');
  });
});
