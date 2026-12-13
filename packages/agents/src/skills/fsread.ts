/**
 * The ONLY filesystem access of the Skills Engine (READ-ONLY).
 *
 * Every call goes through `skillFs` so tests can spy on it and prove which
 * paths were opened. Nothing here writes, creates, renames, deletes or
 * executes anything.
 */
import { constants as fsConstants, type Dir, type Dirent, type Stats } from 'node:fs';
import * as fsp from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';

/** Indirection used by every module of skills/ (spied on by the tests). */
export const skillFs = {
  lstat: (target: string): Promise<Stats> => fsp.lstat(target),
  realpath: (target: string): Promise<string> => fsp.realpath(target),
  opendir: (target: string): Promise<Dir> => fsp.opendir(target),
  /** Files only: SKILL.md and legacy command *.md (enforced by the callers, asserted by the tests). */
  open: (target: string, flags: number): Promise<FileHandle> => fsp.open(target, flags),
};

// O_NONBLOCK: a file swapped for a FIFO after lstat must not block the open.
export const OPEN_FLAGS = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;

export function errorCode(error: unknown): string | undefined {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

export function isDeniedCode(code: string | undefined): boolean {
  return code === 'EACCES' || code === 'EPERM';
}

export function isMissingCode(code: string | undefined): boolean {
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** `candidate` is `root` or strictly below it (both absolute, normalized). */
export function isInside(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return candidate.startsWith(prefix);
}

export interface FileIdentity {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
}

export function sameIdentity(a: FileIdentity, b: FileIdentity): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

export type BoundedRead =
  | { kind: 'missing' }
  | { kind: 'denied' }
  /** Symlink, directory, FIFO, socket, device... never opened. */
  | { kind: 'not-regular' }
  | { kind: 'unreadable' }
  /** Replaced or modified between the expected identity / lstat and the read. */
  | { kind: 'stale' }
  | { kind: 'too-large'; size: number }
  | { kind: 'file'; data: Buffer; stat: Stats; partial: boolean };

export interface ReadBoundedOptions {
  maxBytes: number;
  /** Larger files are not opened (`too-large`). */
  maxFileBytes?: number;
  /** Identity the file must still have (scan lstat, or the scan record). */
  expected?: FileIdentity;
}

/**
 * Bounded read of one regular file: lstat (regular file required, identity
 * compared to `expected`), open(O_RDONLY | O_NOFOLLOW | O_NONBLOCK), fstat
 * must match the lstat, then at most `maxBytes` are read.
 */
export async function readBounded(absolute: string, options: ReadBoundedOptions): Promise<BoundedRead> {
  let info: Stats;
  try {
    info = await skillFs.lstat(absolute);
  } catch (error) {
    const code = errorCode(error);
    if (isMissingCode(code)) return { kind: 'missing' };
    return isDeniedCode(code) ? { kind: 'denied' } : { kind: 'unreadable' };
  }
  if (!info.isFile()) return { kind: 'not-regular' };
  if (options.expected && !sameIdentity(info, options.expected)) return { kind: 'stale' };
  if (options.maxFileBytes !== undefined && info.size > options.maxFileBytes) {
    return { kind: 'too-large', size: info.size };
  }

  let handle: FileHandle;
  try {
    handle = await skillFs.open(absolute, OPEN_FLAGS);
  } catch (error) {
    const code = errorCode(error);
    // ELOOP: now a symlink; ENOENT: removed; ENXIO/EAGAIN: became a FIFO/socket.
    if (code === 'ELOOP' || code === 'ENOENT' || code === 'ENXIO' || code === 'EAGAIN' || code === 'EMLINK') {
      return { kind: 'stale' };
    }
    return isDeniedCode(code) ? { kind: 'denied' } : { kind: 'unreadable' };
  }
  try {
    const current = await handle.stat();
    if (!current.isFile() || !sameIdentity(current, info)) return { kind: 'stale' };
    const length = Math.min(current.size, Math.max(0, Math.floor(options.maxBytes)));
    const data = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await handle.read(data, offset, length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset < length) return { kind: 'stale' }; // shrank while reading
    return { kind: 'file', data, stat: current, partial: current.size > offset };
  } catch {
    return { kind: 'unreadable' };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export type DirListing =
  | { ok: true; entries: Dirent[]; truncated: boolean }
  | { ok: false; state: 'absent' | 'denied' | 'error' };

/** Lists at most `max` entries of a directory (names sorted). Never throws. */
export async function listDir(dir: string, max: number): Promise<DirListing> {
  let handle: Dir;
  try {
    handle = await skillFs.opendir(dir);
  } catch (error) {
    const code = errorCode(error);
    if (isMissingCode(code)) return { ok: false, state: 'absent' };
    return { ok: false, state: isDeniedCode(code) ? 'denied' : 'error' };
  }
  const entries: Dirent[] = [];
  let truncated = false;
  try {
    for (;;) {
      const entry = await handle.read();
      if (entry === null) break;
      if (entries.length >= max) {
        truncated = true;
        break;
      }
      entries.push(entry);
    }
  } catch (error) {
    return { ok: false, state: isDeniedCode(errorCode(error)) ? 'denied' : 'error' };
  } finally {
    await handle.close().catch(() => undefined);
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { ok: true, entries, truncated };
}

/** UTF-8 decoding: BOM stripped; `partial` ignores a sequence cut at the end of the read bytes. */
export function decodeUtf8(data: Buffer, partial: boolean): { text: string; invalid: boolean } {
  let text: string;
  let invalid = false;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data, { stream: partial });
  } catch {
    invalid = true;
    text = new TextDecoder('utf-8').decode(data, { stream: partial });
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return { text, invalid };
}

export function hasNulByte(data: Buffer): boolean {
  return data.includes(0);
}
