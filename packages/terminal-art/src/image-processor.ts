import { Jimp } from 'jimp';

/** Formats accepted for an imported Terminal Art image (Phase 12 v1). */
export const SUPPORTED_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'] as const;
export type SupportedImageExtension = (typeof SUPPORTED_IMAGE_EXTENSIONS)[number];

/** A terminal character cell is taller than it is wide; without this, a converted image looks vertically stretched. */
const CHAR_ASPECT_RATIO = 0.55;

export interface LuminanceGrid {
  columns: number;
  rows: number;
  /** Row-major, one value per cell, 0 (black) to 1 (white). */
  values: number[];
}

/**
 * Decodes an image buffer (PNG/JPEG/WebP, via `jimp` — pure JS, no native
 * binding) and reduces it to a grid of grayscale luminance values sized for
 * ASCII rendering. Never throws on a malformed buffer in the sense of
 * leaking internals: callers catch and surface a user-safe "could not read
 * this image" state.
 */
export async function decodeToLuminanceGrid(buffer: Uint8Array, columns: number): Promise<LuminanceGrid> {
  if (columns < 1) throw new RangeError('columns must be at least 1');
  const image = await Jimp.fromBuffer(buffer);
  const sourceWidth = image.width;
  const sourceHeight = image.height;
  const rows = Math.max(1, Math.round(columns * (sourceHeight / sourceWidth) * CHAR_ASPECT_RATIO));
  image.resize({ w: columns, h: rows });

  const values: number[] = new Array(columns * rows);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const color = image.getPixelColor(x, y);
      const r = (color >>> 24) & 0xff;
      const g = (color >>> 16) & 0xff;
      const b = (color >>> 8) & 0xff;
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      values[y * columns + x] = luminance;
    }
  }
  return { columns, rows, values };
}
