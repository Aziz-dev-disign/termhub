import { constants as fsConstants, type Stats } from 'node:fs';
import { lstat, open, readlink, realpath } from 'node:fs/promises';
import { MAX_DIFF_FILE_BYTES } from '@termhub/shared/constants';
import { looksBinary } from './patch';
import { checkParentInsideRoot, containedPath } from './worktree-path';

/** Version marker of a worktree file: size + mtime (ms). */
export function statStamp(info: Pick<Stats, 'size' | 'mtimeMs'>): string {
  return `${info.size}:${info.mtimeMs}`;
}

export type UntrackedRead =
  /** Lexical or realpath containment failed. */
  | { kind: 'outside' }
  /** Not there any more. */
  | { kind: 'missing' }
  /** A directory, FIFO, socket, device... */
  | { kind: 'not-regular' }
  /** Permission denied or another I/O error. */
  | { kind: 'unreadable' }
  /** Replaced (other inode, now a symlink / FIFO...) or modified between lstat and read. */
  | { kind: 'stale' }
  | { kind: 'too-large'; bytes: number; stamp: string }
  /** Never followed: its target is the content. */
  | { kind: 'symlink'; target: Buffer; stamp: string }
  | { kind: 'file'; data: Buffer; size: number; partial: boolean; binary: boolean; stamp: string };

export interface ReadUntrackedOptions {
  /** Bytes read at most (the rest is not read: `partial`). */
  maxBytes: number;
  /** Larger files are not read at all (`too-large`). Default MAX_DIFF_FILE_BYTES. */
  maxFileBytes?: number;
  /** realpath(root) when already known (listing: computed once). */
  realRoot?: string;
  /** TESTS ONLY: runs between lstat and open (to replace the file deterministically). */
  afterLstat?: () => Promise<void>;
}

// O_NONBLOCK: a file swapped for a FIFO after lstat must not block the open.
const OPEN_FLAGS = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

/**
 * Bounded, READ-ONLY read of an untracked worktree file (no git):
 * 1. lexical containment (`..`, absolute, NUL refused) and realpath of the
 *    parent directory under realpath(root);
 * 2. lstat: symlink -> its target (never followed); non-regular -> refused;
 *    larger than maxFileBytes -> too-large (not opened);
 * 3. open(O_RDONLY | O_NOFOLLOW | O_NONBLOCK); fstat must be the same regular
 *    file (dev, ino, size, mtime) as the lstat, else `stale`;
 * 4. the parent containment is checked again after the open;
 * 5. at most maxBytes are read.
 */
export async function readUntrackedFile(
  root: string,
  relativePath: string,
  options: ReadUntrackedOptions,
): Promise<UntrackedRead> {
  const absolute = containedPath(root, relativePath);
  if (absolute === null) return { kind: 'outside' };
  let realRoot = options.realRoot;
  if (realRoot === undefined) {
    try {
      realRoot = await realpath(root);
    } catch {
      return { kind: 'missing' };
    }
  }
  const parent = await checkParentInsideRoot(root, absolute, realRoot);
  if (parent !== 'inside') return { kind: parent };

  let info: Stats;
  try {
    info = await lstat(absolute);
  } catch (error) {
    return errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR' ? { kind: 'missing' } : { kind: 'unreadable' };
  }
  const stamp = statStamp(info);
  if (info.isSymbolicLink()) {
    try {
      const target = await readlink(absolute, { encoding: 'buffer' });
      return { kind: 'symlink', target, stamp };
    } catch (error) {
      return errorCode(error) === 'ENOENT' || errorCode(error) === 'EINVAL' ? { kind: 'stale' } : { kind: 'unreadable' };
    }
  }
  if (!info.isFile()) return { kind: 'not-regular' };
  if (info.size > (options.maxFileBytes ?? MAX_DIFF_FILE_BYTES)) return { kind: 'too-large', bytes: info.size, stamp };

  if (options.afterLstat) await options.afterLstat();

  let handle;
  try {
    handle = await open(absolute, OPEN_FLAGS);
  } catch (error) {
    const code = errorCode(error);
    // ELOOP: now a symlink; ENOENT: removed; ENXIO/EAGAIN: became a FIFO/socket.
    if (code === 'ELOOP' || code === 'ENOENT' || code === 'ENXIO' || code === 'EAGAIN' || code === 'EMLINK') {
      return { kind: 'stale' };
    }
    return { kind: 'unreadable' };
  }
  try {
    const current = await handle.stat();
    if (
      !current.isFile() ||
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      current.size !== info.size ||
      current.mtimeMs !== info.mtimeMs
    ) {
      return { kind: 'stale' };
    }
    if ((await checkParentInsideRoot(root, absolute, realRoot)) !== 'inside') return { kind: 'stale' };
    const length = Math.min(current.size, Math.max(0, options.maxBytes));
    const data = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await handle.read(data, offset, length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const read = data.subarray(0, offset);
    if (offset < length) return { kind: 'stale' }; // shrank while reading
    return { kind: 'file', data: read, size: current.size, partial: current.size > offset, binary: looksBinary(read), stamp };
  } catch {
    return { kind: 'unreadable' };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Lines of a file as `git diff --numstat` counts them (a final line without newline counts). */
export function countLines(data: Buffer): number {
  if (data.length === 0) return 0;
  let lines = 0;
  for (let index = data.indexOf(0x0a); index !== -1; index = data.indexOf(0x0a, index + 1)) lines += 1;
  return data[data.length - 1] === 0x0a ? lines : lines + 1;
}
