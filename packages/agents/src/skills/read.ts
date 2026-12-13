/**
 * On-demand bounded read and Reveal resolution of a scanned record (READ-ONLY).
 */
import path from 'node:path';
import { MAX_SKILL_CONTENT_BYTES, MAX_SKILL_FILE_BYTES } from '@termhub/shared/constants';
import type { ReadSkill, ResolveSkillRevealPath, SkillRecord } from './contract';
import { errorCode, decodeUtf8, hasNulByte, isInside, isMissingCode, readBounded, skillFs } from './fsread';
import { splitFrontmatter } from './frontmatter';

/** Fixed error messages of `read` (no path, no content). */
export const READ_ERRORS = {
  cancelled: 'cancelled',
  unreadable: 'unreadable',
  denied: 'permission-denied',
  outside: 'outside-skill-root',
} as const;

type ParentCheck = 'inside' | 'outside' | 'missing';

/** realpath(parent of the file) must stay inside the record's confinement root. */
async function checkParent(record: SkillRecord): Promise<ParentCheck> {
  try {
    const parent = await skillFs.realpath(path.dirname(record.absolutePath));
    return isInside(record.confinementRoot, parent) ? 'inside' : 'outside';
  } catch (error) {
    return isMissingCode(errorCode(error)) ? 'missing' : 'outside';
  }
}

export const readSkill: ReadSkill = async (record, options = {}) => {
  const now = options.now ?? Date.now;
  const identity = { fingerprint: record.entry.fingerprint, checkedAt: now() };
  if (options.signal?.aborted) return { ...identity, kind: 'error', message: READ_ERRORS.cancelled };
  // Not a regular file at scan time (symlink, FIFO, denied...): never opened.
  if (record.entry.state === 'unreadable') return { ...identity, kind: 'error', message: READ_ERRORS.unreadable };

  const parent = await checkParent(record);
  if (parent === 'missing') return { ...identity, kind: 'stale' };
  if (parent === 'outside') return { ...identity, kind: 'error', message: READ_ERRORS.outside };

  const maxBytes = Math.max(0, Math.floor(options.maxBytes ?? MAX_SKILL_CONTENT_BYTES));
  const read = await readBounded(record.absolutePath, {
    maxBytes,
    maxFileBytes: MAX_SKILL_FILE_BYTES,
    expected: { dev: record.dev, ino: record.ino, size: record.entry.size, mtimeMs: record.entry.modifiedAt },
  });
  if (options.signal?.aborted) return { ...identity, kind: 'error', message: READ_ERRORS.cancelled };
  switch (read.kind) {
    case 'missing':
    case 'not-regular':
    case 'stale':
      return { ...identity, kind: 'stale' };
    case 'denied':
      return { ...identity, kind: 'error', message: READ_ERRORS.denied };
    case 'unreadable':
      return { ...identity, kind: 'error', message: READ_ERRORS.unreadable };
    case 'too-large':
      return { ...identity, kind: 'too-large', size: read.size };
    case 'file':
      break;
  }
  if (hasNulByte(read.data)) return { ...identity, kind: 'binary' };
  const { text, invalid } = decodeUtf8(read.data, read.partial);
  const split = splitFrontmatter(text);
  return {
    ...identity,
    kind: 'markdown',
    body: split.body,
    frontmatter: split.raw,
    truncated: read.partial,
    invalidUtf8: invalid,
  };
};

export const resolveSkillRevealPath: ResolveSkillRevealPath = async (record) => {
  try {
    const info = await skillFs.lstat(record.absolutePath);
    if (!info.isFile()) return { ok: false, reason: 'not-on-disk' };
  } catch {
    return { ok: false, reason: 'not-on-disk' };
  }
  const parent = await checkParent(record);
  if (parent === 'missing') return { ok: false, reason: 'not-on-disk' };
  if (parent === 'outside') return { ok: false, reason: 'outside-skill-root' };
  return { ok: true, absolutePath: record.absolutePath };
};
