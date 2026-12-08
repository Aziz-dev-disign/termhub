import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { JsonValue } from '@termhub/database';
import {
  DEFAULT_TERMINAL_ART_PREFERENCES,
  TerminalArtPreferencesSchema,
  type DeleteTerminalArtImageRequest,
  type GetRenderedTerminalArtRequest,
  type ImportTerminalArtImageRequest,
  type TerminalArtImageExtension,
  type TerminalArtImageInfo,
  type TerminalArtPreferences,
  type TerminalArtRendered,
} from '@termhub/shared';
import { DEFAULT_GALLERY, decodeToLuminanceGrid, renderAsciiClassic } from '@termhub/terminal-art';
import { TerminalArtImageLimitError, TerminalArtImageNotFoundError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

const PREFERENCES_KEY = 'terminalArt';
const IMAGES_KEY = 'terminalArtImages';
const DEFAULT_MAX_IMAGES = 20;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const EXTENSIONS: readonly TerminalArtImageExtension[] = ['png', 'jpg', 'jpeg', 'webp'];

interface StoredImageMeta extends TerminalArtImageInfo {
  extension: TerminalArtImageExtension;
}

export interface TerminalArtServiceDeps {
  database: DatabaseProvider;
  /** Directory the imported images are stored in (Main passes `userData/terminal-art`). */
  artDir: string;
  now?: () => number;
  maxImages?: number;
}

/**
 * Phase 12 (v1 reduced scope): Terminal Art preferences, imported-image
 * storage, and ASCII rendering. This service only reads/writes preferences
 * and image files; it never touches tmux, Claude Code, Codex, or the
 * terminal data stream — the Renderer decides when to show or hide the
 * rendered lines it gets back.
 *
 * Images are stored as plain files under `artDir` (never as SQLite BLOBs);
 * only their id/extension/import date are kept in `preferences`. An id is
 * always one TermHub generated itself (`randomUUID()`) or a fixed default
 * gallery id — never built from renderer-supplied text.
 */
export class TerminalArtService {
  private readonly now: () => number;
  private readonly maxImages: number;
  /** One cached render per `imageId:columns`; invalidated on import/delete of that image. */
  private readonly renderCache = new Map<string, string[]>();

  constructor(private readonly deps: TerminalArtServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.maxImages = deps.maxImages ?? DEFAULT_MAX_IMAGES;
  }

  getPreferences(): TerminalArtPreferences {
    const db = requireDatabase(this.deps.database);
    const entry = db.preferences.get(PREFERENCES_KEY);
    const parsed = entry ? TerminalArtPreferencesSchema.safeParse(entry.value) : null;
    return parsed?.success ? parsed.data : DEFAULT_TERMINAL_ART_PREFERENCES;
  }

  setPreferences(req: TerminalArtPreferences): TerminalArtPreferences {
    const db = requireDatabase(this.deps.database);
    if (req.imageId !== null && !this.isKnownImageId(req.imageId)) {
      throw new TerminalArtImageNotFoundError();
    }
    db.preferences.set(PREFERENCES_KEY, toJson(req));
    return req;
  }

  listImages(): TerminalArtImageInfo[] {
    return this.readImagesMeta().map(({ id, importedAt }) => ({ id, importedAt }));
  }

  async importImage(req: ImportTerminalArtImageRequest): Promise<TerminalArtImageInfo> {
    const db = requireDatabase(this.deps.database);
    const images = this.readImagesMeta();
    if (images.length >= this.maxImages) throw new TerminalArtImageLimitError(this.maxImages);

    const id = randomUUID();
    const buffer = Buffer.from(req.data, 'base64');
    await mkdir(this.deps.artDir, { recursive: true, mode: DIR_MODE });
    await writeFile(this.imagePath(id, req.extension), buffer, { mode: FILE_MODE });

    const info: StoredImageMeta = { id, importedAt: this.now(), extension: req.extension };
    db.preferences.set(IMAGES_KEY, toJson([...images, info]));
    return { id: info.id, importedAt: info.importedAt };
  }

  async deleteImage(req: DeleteTerminalArtImageRequest): Promise<{ deleted: true }> {
    const db = requireDatabase(this.deps.database);
    const images = this.readImagesMeta();
    const found = images.find((image) => image.id === req.imageId);
    if (!found) throw new TerminalArtImageNotFoundError();

    await rm(this.imagePath(found.id, found.extension), { force: true });
    db.preferences.set(
      IMAGES_KEY,
      toJson(images.filter((image) => image.id !== req.imageId)),
    );
    this.invalidateCache(req.imageId);

    const prefs = this.getPreferences();
    if (prefs.imageId === req.imageId) {
      db.preferences.set(PREFERENCES_KEY, toJson({ ...prefs, imageId: null }));
    }
    return { deleted: true };
  }

  /** Never throws: any failure to read/decode the image surfaces as `{ available: false, reason: 'error' }`. */
  async getRendered(req: GetRenderedTerminalArtRequest): Promise<TerminalArtRendered> {
    const prefs = this.getPreferences();
    if (!prefs.enabled) return { available: false, reason: 'disabled' };
    if (!prefs.imageId) return { available: false, reason: 'no-image' };

    const builtin = DEFAULT_GALLERY.find((entry) => entry.id === prefs.imageId);
    if (builtin) return { available: true, lines: builtin.lines };

    const cacheKey = `${prefs.imageId}:${req.columns}`;
    const cached = this.renderCache.get(cacheKey);
    if (cached) return { available: true, lines: cached };

    const meta = this.readImagesMeta().find((image) => image.id === prefs.imageId);
    if (!meta) return { available: false, reason: 'no-image' };
    try {
      const buffer = await readFile(this.imagePath(meta.id, meta.extension));
      const grid = await decodeToLuminanceGrid(buffer, req.columns);
      const lines = renderAsciiClassic(grid);
      this.renderCache.set(cacheKey, lines);
      return { available: true, lines };
    } catch {
      return { available: false, reason: 'error' };
    }
  }

  private isKnownImageId(imageId: string): boolean {
    if (DEFAULT_GALLERY.some((entry) => entry.id === imageId)) return true;
    return this.readImagesMeta().some((image) => image.id === imageId);
  }

  private readImagesMeta(): StoredImageMeta[] {
    const db = requireDatabase(this.deps.database);
    const entry = db.preferences.get(IMAGES_KEY);
    if (!entry || !Array.isArray(entry.value)) return [];
    const result: StoredImageMeta[] = [];
    for (const raw of entry.value) {
      if (typeof raw !== 'object' || raw === null) continue;
      const { id, importedAt, extension } = raw as Record<string, unknown>;
      if (typeof id !== 'string' || typeof importedAt !== 'number') continue;
      if (!EXTENSIONS.includes(extension as TerminalArtImageExtension)) continue;
      result.push({ id, importedAt, extension: extension as TerminalArtImageExtension });
    }
    return result;
  }

  private imagePath(id: string, extension: TerminalArtImageExtension): string {
    return join(this.deps.artDir, `${id}.${extension}`);
  }

  private invalidateCache(imageId: string): void {
    for (const key of this.renderCache.keys()) {
      if (key.startsWith(`${imageId}:`)) this.renderCache.delete(key);
    }
  }
}

function toJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}
