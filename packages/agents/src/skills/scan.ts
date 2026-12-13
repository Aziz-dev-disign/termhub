/**
 * READ-ONLY, bounded scan of the skill locations (plan §2, §4).
 *
 * Only `SKILL.md` files and legacy command `*.md` files are opened, through
 * `readBounded` (regular file, O_NOFOLLOW, identity re-checked). Skill folders
 * are listed to count supporting files; nothing else is ever opened, nothing
 * is executed or written.
 */
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import path from 'node:path';
import type { SkillLocation, SkillLocationState, SkillNotIndexed, SkillSupportingFiles, SkillWarning } from '@termhub/shared';
import {
  MAX_SKILLS_ENTRIES,
  MAX_SKILLS_PER_LOCATION,
  MAX_SKILL_FILE_BYTES,
  SKILL_COMMANDS_MAX_DEPTH,
  SKILL_DIR_MAX_LISTED,
  SKILL_INDEX_READ_BYTES,
  SKILLS_SCAN_TIMEOUT_MS,
} from '@termhub/shared/constants';
import { analyzeChanges, buildRecords, type ScannedLocation, type SkillCandidate } from './analyze';
import type { ScanSkillsOptions, SkillsScanResult } from './contract';
import { describeSkill } from './describe';
import { errorCode, isDeniedCode, isInside, isMissingCode, listDir, readBounded, skillFs } from './fsread';
import { buildLocations, compatibilityOf, type LocationDef } from './locations';

/** Entries listed per location directory (non-skill entries included) before giving up (`truncated`). */
export const LOCATION_LIST_MAX = MAX_SKILLS_PER_LOCATION * 4;
/** Error reason of a scan over its deadline. */
export const SCAN_TIMEOUT_REASON = 'timeout';

const SKILL_FILE = 'SKILL.md';

class ScanStop extends Error {
  constructor(readonly kind: 'cancelled' | 'timeout') {
    super(kind);
  }
}

interface ScanContext {
  signal: AbortSignal | undefined;
  deadline: number;
  /** Set when the scan was stopped (the timer won the race): stop early. */
  stopped: boolean;
  /** realpaths of Claude skill folders already loaded (load once, highest precedence first). */
  claudeFolders: Set<string>;
  realHome: string;
  candidates: SkillCandidate[];
  truncated: boolean;
}

function check(ctx: ScanContext): void {
  if (ctx.signal?.aborted) throw new ScanStop('cancelled');
  if (ctx.stopped || Date.now() >= ctx.deadline) throw new ScanStop('timeout');
}

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

const EMPTY_HASH = sha256(Buffer.alloc(0));

function emptySupporting(): SkillSupportingFiles {
  return { scripts: 0, references: 0, assets: 0, other: 0, truncated: false };
}

/** Counts the skill folder's entries by listing only (never opens a file). */
async function countSupportingFiles(folder: string): Promise<SkillSupportingFiles> {
  const counts = emptySupporting();
  let budget = SKILL_DIR_MAX_LISTED;
  const top = await listDir(folder, budget);
  if (!top.ok) return counts;
  if (top.truncated) counts.truncated = true;
  budget -= top.entries.length;
  for (const entry of top.entries) {
    if (entry.name === SKILL_FILE) continue;
    const category = entry.name === 'scripts' || entry.name === 'references' || entry.name === 'assets' ? entry.name : null;
    if (category === null) {
      counts.other += 1;
      continue;
    }
    if (!entry.isDirectory() || budget <= 0) {
      counts[category] += 1;
      if (entry.isDirectory()) counts.truncated = true;
      continue;
    }
    const inner = await listDir(path.join(folder, entry.name), budget);
    if (!inner.ok) continue;
    counts[category] += inner.entries.length;
    budget -= inner.entries.length;
    if (inner.truncated) counts.truncated = true;
  }
  return counts;
}

interface FileTarget {
  def: LocationDef;
  /** Displayed path of the file. */
  displayPath: string;
  /** Real path of the file (parent directories resolved). */
  realFile: string;
  confinementRoot: string;
  baseName: string;
  commandDirs: string[];
  symlinkTarget: string | null;
  supportingFiles: SkillSupportingFiles;
  extraWarnings: SkillWarning[];
}

function unreadableCandidate(target: FileTarget, info: Stats | null): SkillCandidate {
  const { def } = target;
  const described = describeSkill({
    format: def.format,
    scope: def.scope,
    baseName: target.baseName,
    commandDirs: target.commandDirs,
    data: null,
    partial: false,
    checkReservedSynced: def.checkReservedSynced,
  });
  const size = info?.size ?? 0;
  const mtimeMs = info?.mtimeMs ?? 0;
  return {
    entry: {
      agent: def.agent,
      format: def.format,
      scope: def.scope,
      source: def.source,
      compatibility: compatibilityOf(def.source),
      name: described.name,
      nameOrigin: described.nameOrigin,
      invocation: described.invocation,
      description: null,
      path: target.displayPath,
      symlinkTarget: target.symlinkTarget,
      modifiedAt: mtimeMs,
      size,
      fingerprint: `${size}:${mtimeMs}:${EMPTY_HASH}`,
      fields: [],
      supportingFiles: target.supportingFiles,
      state: 'unreadable',
      warnings: [...def.warnings.map((code) => ({ code })), ...target.extraWarnings, ...described.warnings],
    },
    absolutePath: target.realFile,
    confinementRoot: target.confinementRoot,
    dev: info?.dev ?? 0,
    ino: info?.ino ?? 0,
    contentKey: null,
  };
}

/** lstat + bounded index read of one SKILL.md / command file. */
async function describeFile(target: FileTarget): Promise<SkillCandidate | null> {
  let info: Stats;
  try {
    info = await skillFs.lstat(target.realFile);
  } catch (error) {
    const code = errorCode(error);
    if (isMissingCode(code)) return null; // not a skill
    return unreadableCandidate(target, null);
  }
  // A symlinked SKILL.md / command file, FIFO, socket, device... is never opened.
  if (!info.isFile()) return unreadableCandidate(target, info);
  if (!isInside(target.confinementRoot, path.dirname(target.realFile))) return unreadableCandidate(target, info);

  const read = await readBounded(target.realFile, { maxBytes: SKILL_INDEX_READ_BYTES, expected: info });
  if (read.kind !== 'file') return read.kind === 'missing' ? null : unreadableCandidate(target, info);

  const { def } = target;
  const described = describeSkill({
    format: def.format,
    scope: def.scope,
    baseName: target.baseName,
    commandDirs: target.commandDirs,
    data: read.data,
    partial: read.partial,
    checkReservedSynced: def.checkReservedSynced,
  });
  const hash = sha256(read.data);
  const { size, mtimeMs } = read.stat;
  return {
    entry: {
      agent: def.agent,
      format: def.format,
      scope: def.scope,
      source: def.source,
      compatibility: compatibilityOf(def.source),
      name: described.name,
      nameOrigin: described.nameOrigin,
      invocation: described.invocation,
      description: described.description,
      path: target.displayPath,
      symlinkTarget: target.symlinkTarget,
      modifiedAt: mtimeMs,
      size,
      fingerprint: `${size}:${mtimeMs}:${hash}`,
      fields: described.fields,
      supportingFiles: target.supportingFiles,
      state: size > MAX_SKILL_FILE_BYTES ? 'too-large' : described.state,
      warnings: [...def.warnings.map((code) => ({ code })), ...target.extraWarnings, ...described.warnings],
    },
    absolutePath: target.realFile,
    confinementRoot: target.confinementRoot,
    dev: read.stat.dev,
    ino: read.stat.ino,
    contentKey: `${size}:${hash}`,
  };
}

interface LocationTally {
  count: number;
  state: SkillLocationState;
}

/** Adds a candidate unless a cap is reached (returns false to stop the location). */
function push(ctx: ScanContext, tally: LocationTally, candidate: SkillCandidate): boolean {
  if (ctx.candidates.length >= MAX_SKILLS_ENTRIES || tally.count >= MAX_SKILLS_PER_LOCATION) {
    tally.state = 'truncated';
    ctx.truncated = true;
    return false;
  }
  ctx.candidates.push(candidate);
  tally.count += 1;
  return true;
}

async function scanSkillsLayout(def: LocationDef, realDir: string, ctx: ScanContext, tally: LocationTally): Promise<void> {
  const listing = await listDir(realDir, LOCATION_LIST_MAX);
  if (!listing.ok) {
    tally.state = listing.state === 'absent' ? 'absent' : listing.state;
    return;
  }
  if (listing.truncated) {
    tally.state = 'truncated';
    ctx.truncated = true;
  }
  // Resolve each folder first: real folders before symlinks (a symlink to an
  // already listed folder is the duplicate, not the folder itself).
  const folders: { name: string; real: string; link: boolean }[] = [];
  for (const dirent of listing.entries) {
    check(ctx);
    if (def.exclude(dirent.name)) continue;
    const entryPath = path.join(realDir, dirent.name);
    let info: Stats;
    try {
      info = await skillFs.lstat(entryPath);
    } catch {
      continue;
    }
    if (info.isDirectory()) {
      folders.push({ name: dirent.name, real: entryPath, link: false });
    } else if (info.isSymbolicLink()) {
      let real: string;
      try {
        real = await skillFs.realpath(entryPath); // ELOOP for a loop: skipped
        if (!(await skillFs.lstat(real)).isDirectory()) continue;
      } catch {
        continue;
      }
      // A link to the location itself or one of its parents is a loop.
      if (isInside(real, realDir)) continue;
      folders.push({ name: dirent.name, real, link: true });
    }
  }
  folders.sort((a, b) => Number(a.link) - Number(b.link) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const folder of folders) {
    check(ctx);
    if (def.agent === 'claude-code' && ctx.claudeFolders.has(folder.real)) continue; // loaded once
    const extraWarnings: SkillWarning[] = [];
    if (folder.link && !isInside(ctx.realHome, folder.real)) extraWarnings.push({ code: 'symlink-outside-home' });
    const target: FileTarget = {
      def,
      displayPath: path.join(def.dir, folder.name, SKILL_FILE),
      realFile: path.join(folder.real, SKILL_FILE),
      confinementRoot: folder.real,
      baseName: folder.name,
      commandDirs: [],
      symlinkTarget: folder.link ? folder.real : null,
      supportingFiles: emptySupporting(),
      extraWarnings,
    };
    const candidate = await describeFile(target);
    if (candidate === null) continue;
    candidate.entry.supportingFiles = await countSupportingFiles(folder.real);
    if (!push(ctx, tally, candidate)) return;
    if (def.agent === 'claude-code') ctx.claudeFolders.add(folder.real);
  }
}

async function scanCommandsLayout(
  def: LocationDef,
  realRoot: string,
  dirs: string[],
  ctx: ScanContext,
  tally: LocationTally,
): Promise<boolean> {
  const listing = await listDir(path.join(realRoot, ...dirs), LOCATION_LIST_MAX);
  if (!listing.ok) {
    if (dirs.length === 0) tally.state = listing.state;
    return true;
  }
  if (listing.truncated) {
    tally.state = 'truncated';
    ctx.truncated = true;
  }
  for (const dirent of listing.entries) {
    check(ctx);
    if (def.exclude(dirent.name)) continue;
    // Symlinked sub-directories are not followed (a file outside the commands folder is never read).
    if (dirent.isDirectory()) {
      if (dirs.length < SKILL_COMMANDS_MAX_DEPTH) {
        if (!(await scanCommandsLayout(def, realRoot, [...dirs, dirent.name], ctx, tally))) return false;
      }
      continue;
    }
    if (!dirent.name.endsWith('.md') || dirent.name.length <= 3) continue;
    const target: FileTarget = {
      def,
      displayPath: path.join(def.dir, ...dirs, dirent.name),
      realFile: path.join(realRoot, ...dirs, dirent.name),
      confinementRoot: realRoot,
      baseName: dirent.name.slice(0, -3),
      commandDirs: dirs,
      symlinkTarget: null,
      supportingFiles: emptySupporting(),
      extraWarnings: [],
    };
    const candidate = await describeFile(target);
    if (candidate === null) continue;
    if (!push(ctx, tally, candidate)) return false;
  }
  return true;
}

async function scanLocation(def: LocationDef, ctx: ScanContext): Promise<ScannedLocation> {
  const location: SkillLocation = {
    agent: def.agent,
    format: def.format,
    scope: def.scope,
    source: def.source,
    path: def.dir,
    state: 'found',
    count: 0,
  };
  if (ctx.candidates.length >= MAX_SKILLS_ENTRIES) {
    ctx.truncated = true;
    return { location: { ...location, state: 'truncated' }, realDir: null };
  }
  let realDir: string;
  try {
    realDir = await skillFs.realpath(def.dir);
    if (!(await skillFs.lstat(realDir)).isDirectory()) {
      return { location: { ...location, state: 'absent' }, realDir: null };
    }
  } catch (error) {
    const code = errorCode(error);
    const state: SkillLocationState = isMissingCode(code) ? 'absent' : isDeniedCode(code) ? 'denied' : 'error';
    return { location: { ...location, state }, realDir: null };
  }
  const tally: LocationTally = { count: 0, state: 'found' };
  if (def.layout === 'skills') await scanSkillsLayout(def, realDir, ctx, tally);
  else await scanCommandsLayout(def, realDir, [], ctx, tally);
  return { location: { ...location, state: tally.state, count: tally.count }, realDir };
}

async function exists(target: string): Promise<boolean> {
  try {
    await skillFs.lstat(target);
    return true;
  } catch {
    return false;
  }
}

async function runScan(options: ScanSkillsOptions, ctx: ScanContext, checkedAt: number): Promise<SkillsScanResult> {
  const { roots, project } = options;
  try {
    ctx.realHome = await skillFs.realpath(roots.home);
  } catch {
    ctx.realHome = path.resolve(roots.home);
  }
  const scanned: ScannedLocation[] = [];
  for (const def of buildLocations(roots, project)) {
    check(ctx);
    scanned.push(await scanLocation(def, ctx));
  }
  const notIndexed: SkillNotIndexed[] = ['claude-plugins', 'codex-plugins', 'codex-builtin'];
  if (project) notIndexed.push('nested-project');
  notIndexed.push('add-dir');
  if (await exists(path.join(roots.home, '.claude', 'skills', '.trash'))) notIndexed.push('trash');
  check(ctx);

  const records = buildRecords(ctx.candidates);
  const { removed, snapshot } = analyzeChanges(records, options.previous, scanned, checkedAt);
  const watchRoots = [
    ...new Set(
      scanned
        .filter((item) => item.realDir !== null && (item.location.state === 'found' || item.location.state === 'truncated'))
        .map((item) => item.realDir as string),
    ),
  ];
  return {
    state: 'ready',
    checkedAt,
    records,
    removed,
    locations: scanned.map((item) => item.location),
    notIndexed,
    truncated: ctx.truncated,
    snapshot,
    watchRoots,
  };
}

/** See `ScanSkills` (contract.ts). */
export async function scanSkills(options: ScanSkillsOptions): Promise<SkillsScanResult> {
  const now = options.now ?? Date.now;
  const checkedAt = now();
  const timeoutMs = Math.max(0, options.timeoutMs ?? SKILLS_SCAN_TIMEOUT_MS);
  const ctx: ScanContext = {
    signal: options.signal,
    deadline: Date.now() + timeoutMs,
    stopped: false,
    claudeFolders: new Set(),
    realHome: options.roots.home,
    candidates: [],
    truncated: false,
  };
  if (options.signal?.aborted) return { state: 'cancelled', checkedAt };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const guard = new Promise<ScanStop>((resolve) => {
    timer = setTimeout(() => resolve(new ScanStop('timeout')), timeoutMs);
    onAbort = () => resolve(new ScanStop('cancelled'));
    options.signal?.addEventListener('abort', onAbort, { once: true });
  });
  const work = runScan(options, ctx, checkedAt).catch((error: unknown) => {
    if (error instanceof ScanStop) return error;
    throw error;
  });
  try {
    const outcome = await Promise.race([work, guard]);
    if (outcome instanceof ScanStop) {
      ctx.stopped = true;
      return outcome.kind === 'cancelled'
        ? { state: 'cancelled', checkedAt }
        : { state: 'error', reason: SCAN_TIMEOUT_REASON, checkedAt };
    }
    return outcome;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
  }
}
