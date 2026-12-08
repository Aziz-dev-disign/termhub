import type { LuminanceGrid } from './image-processor';

/**
 * ASCII Classic density ramp (Phase 12 v1's only mode): darkest to lightest.
 * Index chosen by luminance, so a dark terminal background shows dense
 * glyphs where the source image is bright, and nothing where it is dark.
 */
export const ASCII_CLASSIC_RAMP = ' .:-=+*#%@';

/** Pure: a decoded luminance grid -> one string per row, using the ASCII Classic ramp. */
export function renderAsciiClassic(grid: LuminanceGrid, ramp: string = ASCII_CLASSIC_RAMP): string[] {
  if (ramp.length === 0) throw new RangeError('ramp must not be empty');
  const lines: string[] = [];
  for (let y = 0; y < grid.rows; y += 1) {
    let line = '';
    for (let x = 0; x < grid.columns; x += 1) {
      const luminance = grid.values[y * grid.columns + x] ?? 0;
      const index = Math.min(ramp.length - 1, Math.max(0, Math.round(luminance * (ramp.length - 1))));
      line += ramp[index];
    }
    lines.push(line);
  }
  return lines;
}
