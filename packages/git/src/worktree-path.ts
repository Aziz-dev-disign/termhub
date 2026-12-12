import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { RevealPathResult } from './changes-contract';

/**
 * Lexical containment of a repository-relative path: rejects an empty path,
 * NUL, an absolute path and any `..` segment, then requires the resolved path
 * to stay strictly under `root`. Returns the absolute path or null.
 */
export function containedPath(root: string, relativePath: string): string | null {
  if (!path.isAbsolute(root)) return null;
  if (relativePath.length === 0 || relativePath.includes('\0')) return null;
  if (path.isAbsolute(relativePath)) return null;
  if (relativePath.split(/[\\/]/).includes('..')) return null;
  const base = path.resolve(root);
  const absolute = path.resolve(base, relativePath);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  return absolute.startsWith(prefix) ? absolute : null;
}

function isInside(realRoot: string, candidate: string): boolean {
  if (candidate === realRoot) return true;
  const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  return candidate.startsWith(prefix);
}

export type ParentCheck = 'inside' | 'outside' | 'missing';

/**
 * The real path of `absolute`'s parent directory must stay under the real
 * path of `root` (a parent directory that is a symlink to the outside is
 * refused). The file itself is not resolved (it may be a symlink: never followed).
 */
export async function checkParentInsideRoot(root: string, absolute: string, realRoot?: string): Promise<ParentCheck> {
  let resolvedRoot: string;
  let resolvedParent: string;
  try {
    resolvedRoot = realRoot ?? (await realpath(root));
  } catch {
    return 'missing';
  }
  try {
    resolvedParent = await realpath(path.dirname(absolute));
  } catch {
    return 'missing';
  }
  return isInside(resolvedRoot, resolvedParent) ? 'inside' : 'outside';
}

/**
 * Resolves `relativePath` under `root` for "Reveal in Finder" (READ-ONLY):
 * lexical containment, parent realpath containment, then lstat (a symlink is
 * revealed itself, never followed; a missing path is `not-on-disk`).
 */
export async function resolveRevealPath(root: string, relativePath: string): Promise<RevealPathResult> {
  const absolute = containedPath(root, relativePath);
  if (absolute === null) return { ok: false, reason: 'outside-repository' };
  const parent = await checkParentInsideRoot(root, absolute);
  if (parent === 'outside') return { ok: false, reason: 'outside-repository' };
  if (parent === 'missing') return { ok: false, reason: 'not-on-disk' };
  try {
    await lstat(absolute);
  } catch {
    return { ok: false, reason: 'not-on-disk' };
  }
  return { ok: true, absolutePath: absolute };
}
