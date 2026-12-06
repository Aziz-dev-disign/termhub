import { constants, promises as fsp, type Stats } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import type { ProjectAvailability } from '@termhub/shared';
import { ProjectPathInvalidError } from './errors';

/**
 * Project folder validation and availability checks.
 *
 * Never imports Electron and never writes to the file system: it only reads
 * metadata (realpath / stat / access), so it is safe to run on any path.
 */

/** Read + traverse: what a terminal session needs to `cd` into the folder. */
const FOLDER_ACCESS_MODE = constants.R_OK | constants.X_OK;

/** Upper bound of one availability check (slow or unmounted network volumes). */
export const AVAILABILITY_TIMEOUT_MS = 1500;

function errnoCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const { code } = err as { code: unknown };
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function isRoot(path: string): boolean {
  return path === sep;
}

/**
 * Validates a user-supplied folder and returns its canonical path:
 * symlinks resolved and on-disk letter case (APFS is case-insensitive, and
 * `realpath(3)` returns the case stored on disk), so that the UNIQUE
 * constraint on `projects.path` matches the physical folder.
 *
 * Throws ProjectPathInvalidError when the path is relative, does not exist,
 * is not a directory, is not readable + traversable, or is `/`.
 */
export function canonicalizeProjectPath(input: string): Promise<string> {
  return canonicalizeDirectory(input, { allowRoot: false });
}

/**
 * Phase 4: same validation for a session working directory (any existing,
 * readable + traversable folder; `/` is allowed there).
 * Throws ProjectPathInvalidError (callers map it to their own error).
 */
export function canonicalizeWorkingDirectory(input: string): Promise<string> {
  return canonicalizeDirectory(input, { allowRoot: true });
}

async function canonicalizeDirectory(input: string, options: { allowRoot: boolean }): Promise<string> {
  if (!isAbsolute(input)) throw new ProjectPathInvalidError('not-absolute');
  const normalized = resolve(input);
  if (!options.allowRoot && isRoot(normalized)) throw new ProjectPathInvalidError('root');

  let canonical: string;
  try {
    canonical = await fsp.realpath(normalized);
  } catch (err) {
    throw new ProjectPathInvalidError(reasonForFsError(err));
  }
  // A symlink may point at the root.
  if (!options.allowRoot && isRoot(canonical)) throw new ProjectPathInvalidError('root');

  let stats: Stats;
  try {
    stats = await fsp.stat(canonical);
  } catch (err) {
    throw new ProjectPathInvalidError(reasonForFsError(err));
  }
  if (!stats.isDirectory()) throw new ProjectPathInvalidError('not-directory');

  try {
    await fsp.access(canonical, FOLDER_ACCESS_MODE);
  } catch (err) {
    const reason = reasonForFsError(err);
    throw new ProjectPathInvalidError(reason === 'not-found' ? 'not-found' : 'permission-denied');
  }
  return canonical;
}

function reasonForFsError(err: unknown): 'not-found' | 'not-directory' | 'permission-denied' {
  switch (errnoCode(err)) {
    case 'ENOENT':
    case 'ENOTDIR': // a parent component is a file: the folder cannot exist
      return 'not-found';
    case 'EACCES':
    case 'EPERM':
      return 'permission-denied';
    default:
      // ELOOP, ENAMETOOLONG, EIO...: not usable as a folder.
      return 'not-found';
  }
}

/** File system primitives used by the availability check (injectable for tests). */
export interface AvailabilityFs {
  stat(path: string): Promise<Pick<Stats, 'isDirectory'>>;
  access(path: string, mode: number): Promise<void>;
}

const nodeFs: AvailabilityFs = {
  stat: (path) => fsp.stat(path),
  access: (path, mode) => fsp.access(path, mode),
};

export interface AvailabilityOptions {
  timeoutMs?: number;
  fs?: AvailabilityFs;
}

/**
 * Checks the on-disk state of a registered project folder. Never throws,
 * never mutates anything, and resolves within `timeoutMs` even if the
 * underlying call hangs (a timed-out check reports `inaccessible`).
 */
export function checkProjectAvailability(path: string, options: AvailabilityOptions = {}): Promise<ProjectAvailability> {
  const { timeoutMs = AVAILABILITY_TIMEOUT_MS, fs = nodeFs } = options;
  return new Promise<ProjectAvailability>((resolvePromise) => {
    let settled = false;
    const settle = (value: ProjectAvailability): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(value);
    };
    const timer = setTimeout(() => settle('inaccessible'), timeoutMs);
    probe(path, fs).then(settle, () => settle('inaccessible'));
  });
}

async function probe(path: string, fs: AvailabilityFs): Promise<ProjectAvailability> {
  let stats: Pick<Stats, 'isDirectory'>;
  try {
    stats = await fs.stat(path);
  } catch (err) {
    const code = errnoCode(err);
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'inaccessible';
  }
  if (!stats.isDirectory()) return 'inaccessible';
  try {
    await fs.access(path, FOLDER_ACCESS_MODE);
  } catch (err) {
    return errnoCode(err) === 'ENOENT' ? 'missing' : 'inaccessible';
  }
  return 'available';
}
