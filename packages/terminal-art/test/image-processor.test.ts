import { Jimp } from 'jimp';
import { describe, expect, it } from 'vitest';
import { decodeToLuminanceGrid } from '../src/image-processor';

async function pngBuffer(width: number, height: number, color: number): Promise<Uint8Array> {
  const image = new Jimp({ width, height, color });
  return image.getBuffer('image/png');
}

describe('decodeToLuminanceGrid', () => {
  it('a solid white image decodes to luminance near 1 everywhere', async () => {
    const buffer = await pngBuffer(10, 10, 0xffffffff);
    const grid = await decodeToLuminanceGrid(buffer, 4);
    expect(grid.columns).toBe(4);
    expect(grid.values.every((v) => v > 0.95)).toBe(true);
  });

  it('a solid black image decodes to luminance near 0 everywhere', async () => {
    const buffer = await pngBuffer(10, 10, 0x000000ff);
    const grid = await decodeToLuminanceGrid(buffer, 4);
    expect(grid.values.every((v) => v < 0.05)).toBe(true);
  });

  it('reduces row count for a landscape image and raises it for a portrait one', async () => {
    const landscape = await decodeToLuminanceGrid(await pngBuffer(200, 50, 0xffffffff), 20);
    const portrait = await decodeToLuminanceGrid(await pngBuffer(50, 200, 0xffffffff), 20);
    expect(landscape.rows).toBeLessThan(portrait.rows);
  });

  it('values array has exactly columns * rows entries', async () => {
    const grid = await decodeToLuminanceGrid(await pngBuffer(40, 40, 0x808080ff), 12);
    expect(grid.values).toHaveLength(grid.columns * grid.rows);
  });

  it('rejects fewer than 1 column', async () => {
    await expect(decodeToLuminanceGrid(await pngBuffer(10, 10, 0xffffffff), 0)).rejects.toBeInstanceOf(RangeError);
  });

  it('rejects a buffer that is not a decodable image', async () => {
    await expect(decodeToLuminanceGrid(new TextEncoder().encode('not an image'), 4)).rejects.toThrow();
  });
});
