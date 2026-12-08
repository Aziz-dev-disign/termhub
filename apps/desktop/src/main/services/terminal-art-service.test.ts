import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { JsonValue, PreferenceEntry, TermHubDatabase } from '@termhub/database';
import { TerminalArtService } from './terminal-art-service';

function fakeDatabase() {
  const store = new Map<string, JsonValue>();
  const db = {
    preferences: {
      get: (key: string): PreferenceEntry | undefined => {
        const value = store.get(key);
        return value === undefined ? undefined : { key, value, updatedAt: 0 };
      },
      set: (key: string, value: JsonValue): PreferenceEntry => {
        store.set(key, value);
        return { key, value, updatedAt: 0 };
      },
      list: () => [],
      delete: () => false,
    },
  } as unknown as TermHubDatabase;
  return { db, provider: { database: db } };
}

async function pngBase64(width: number, height: number): Promise<string> {
  const { Jimp } = await import('jimp');
  const image = new Jimp({ width, height, color: 0xffffffff });
  const buffer = await image.getBuffer('image/png');
  return Buffer.from(buffer).toString('base64');
}

describe('TerminalArtService', () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function setup() {
    dir = mkdtempSync(join(tmpdir(), 'termhub-terminal-art-'));
    const { provider } = fakeDatabase();
    const service = new TerminalArtService({ database: provider, artDir: dir, now: () => 42 });
    return { service };
  }

  it('getPreferences returns the default (disabled, no image) when nothing was ever stored', () => {
    const { service } = setup();
    expect(service.getPreferences()).toEqual({ enabled: false, imageId: null });
  });

  it('setPreferences accepts a default gallery id and persists it', () => {
    const { service } = setup();
    const result = service.setPreferences({ enabled: true, imageId: 'default-diamond' });
    expect(result).toEqual({ enabled: true, imageId: 'default-diamond' });
    expect(service.getPreferences()).toEqual({ enabled: true, imageId: 'default-diamond' });
  });

  it('setPreferences refuses an unknown imageId (not a default, not an imported image)', () => {
    const { service } = setup();
    expect(() => service.setPreferences({ enabled: true, imageId: 'not-a-real-id' })).toThrow('no longer exists');
  });

  it('getRendered returns disabled / no-image before anything is configured', async () => {
    const { service } = setup();
    await expect(service.getRendered({ columns: 40 })).resolves.toEqual({ available: false, reason: 'disabled' });
    service.setPreferences({ enabled: true, imageId: null });
    await expect(service.getRendered({ columns: 40 })).resolves.toEqual({ available: false, reason: 'no-image' });
  });

  it('getRendered returns the default gallery lines as-is for a built-in id', async () => {
    const { service } = setup();
    service.setPreferences({ enabled: true, imageId: 'default-diamond' });
    const result = await service.getRendered({ columns: 40 });
    expect(result.available).toBe(true);
    if (result.available) expect(result.lines.length).toBeGreaterThan(0);
  });

  it('importImage stores the file and metadata; getRendered then produces an ASCII grid from it', async () => {
    const { service } = setup();
    const data = await pngBase64(20, 20);
    const info = await service.importImage({ data, extension: 'png' });
    expect(info.importedAt).toBe(42);
    expect(service.listImages()).toEqual([{ id: info.id, importedAt: 42 }]);

    service.setPreferences({ enabled: true, imageId: info.id });
    const result = await service.getRendered({ columns: 10 });
    expect(result.available).toBe(true);
    if (result.available) {
      expect(result.lines.length).toBeGreaterThan(0);
      expect(result.lines[0]).toHaveLength(10);
    }
  });

  it('deleteImage removes the file/metadata and resets the selected preference if it pointed there', async () => {
    const { service } = setup();
    const info = await service.importImage({ data: await pngBase64(10, 10), extension: 'png' });
    service.setPreferences({ enabled: true, imageId: info.id });

    await expect(service.deleteImage({ imageId: info.id })).resolves.toEqual({ deleted: true });
    expect(service.listImages()).toEqual([]);
    expect(service.getPreferences()).toEqual({ enabled: true, imageId: null });
  });

  it('deleteImage on an unknown id throws (user-safe message)', async () => {
    const { service } = setup();
    await expect(service.deleteImage({ imageId: 'ghost' })).rejects.toThrow('no longer exists');
  });

  it('importImage refuses once maxImages is reached', async () => {
    dir = mkdtempSync(join(tmpdir(), 'termhub-terminal-art-'));
    const { provider } = fakeDatabase();
    const service = new TerminalArtService({ database: provider, artDir: dir, maxImages: 1 });
    const data = await pngBase64(5, 5);
    await service.importImage({ data, extension: 'png' });
    await expect(service.importImage({ data, extension: 'png' })).rejects.toThrow('At most 1');
  });
});
