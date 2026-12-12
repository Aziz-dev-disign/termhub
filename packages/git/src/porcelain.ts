import type { GitCounts, GitFileChange, GitSync } from '@termhub/shared';

/**
 * Result of `git status --porcelain=v2 --branch -z`. Pure data: the parser
 * never touches the file system and never interprets a path.
 */
export interface PorcelainStatus {
  /** Full HEAD oid, null before the first commit (`(initial)`). */
  oid: string | null;
  /** Branch name, null when HEAD is detached. */
  branch: string | null;
  detached: boolean;
  initial: boolean;
  sync: GitSync;
  counts: GitCounts;
  /** At most `maxFiles` entries, in Git's order. */
  files: GitFileChange[];
  filesTruncated: boolean;
}

export class PorcelainParseError extends Error {
  override readonly name = 'PorcelainParseError';
}

type Kind = GitFileChange['kind'];

/** Field counts before the path (space separated), per entry type. */
const ORDINARY_FIELDS = 8; // 1 XY sub mH mI mW hH hI path
const RENAME_FIELDS = 9; //   2 XY sub mH mI mW hH hI Xscore path NUL orig
const UNMERGED_FIELDS = 10; // u XY sub m1 m2 m3 mW h1 h2 h3 path

const XY_CODES = new Set(['.', 'M', 'T', 'A', 'D', 'R', 'C', 'U']);

/** Splits `count` space-separated fields; the remainder (may contain spaces) is the path. */
function splitFields(record: string, count: number): { fields: string[]; path: string } {
  const fields: string[] = [];
  let start = 0;
  for (let i = 0; i < count; i += 1) {
    const space = record.indexOf(' ', start);
    if (space < 0) throw new PorcelainParseError('Truncated status entry');
    fields.push(record.slice(start, space));
    start = space + 1;
  }
  const path = record.slice(start);
  if (path.length === 0) throw new PorcelainParseError('Status entry without a path');
  return { fields, path };
}

function parseXy(xy: string | undefined): { x: string; y: string } {
  if (xy === undefined || xy.length !== 2) throw new PorcelainParseError('Invalid XY field');
  const x = xy.charAt(0);
  const y = xy.charAt(1);
  if (!XY_CODES.has(x) || !XY_CODES.has(y)) throw new PorcelainParseError('Invalid XY field');
  return { x, y };
}

/** Most significant change of a tracked (non-conflicted) entry. */
function kindOf(x: string, y: string): Kind {
  const codes = [x, y];
  if (codes.includes('R')) return 'renamed';
  if (codes.includes('C')) return 'copied';
  if (codes.includes('A')) return 'added';
  if (codes.includes('D')) return 'deleted';
  if (codes.includes('T')) return 'type-changed';
  return 'modified';
}

const AB_PATTERN = /^\+(\d+) -(\d+)$/;

/** Fields shared by tracked entries (`1` and `2`), exactly as printed by git. */
interface TrackedFields {
  /** Index (staged) code: `.`, M, T, A, D, R, C. */
  x: string;
  /** Worktree (unstaged) code. */
  y: string;
  /** Submodule state (`N...` for a regular file). */
  sub: string;
  /** Octal modes in HEAD, index, worktree. */
  mH: string;
  mI: string;
  mW: string;
  /** Object ids in HEAD and index. */
  hH: string;
  hI: string;
}

/**
 * One raw porcelain v2 entry (internal: the Changes Explorer needs the exact
 * X / Y codes, modes and object ids; `parsePorcelainV2` keeps its own mapping).
 */
export type PorcelainEntry =
  | ({ type: 'ordinary'; path: string } & TrackedFields)
  | ({ type: 'rename'; path: string; originalPath: string; /** `R<score>` / `C<score>`. */ score: string } & TrackedFields)
  | {
      type: 'unmerged';
      x: string;
      y: string;
      sub: string;
      /** Stage 1 (base), 2 (ours), 3 (theirs) and worktree modes; stage object ids. */
      m1: string;
      m2: string;
      m3: string;
      mW: string;
      h1: string;
      h2: string;
      h3: string;
      path: string;
    }
  | { type: 'untracked'; path: string };

export interface PorcelainEntries {
  /** Full HEAD oid, null before the first commit (`(initial)`). */
  oid: string | null;
  branch: string | null;
  detached: boolean;
  initial: boolean;
  sync: GitSync;
  /** Every entry, in Git's order (ignored `!` entries skipped). */
  entries: PorcelainEntry[];
}

/**
 * Parses NUL-terminated porcelain v2 output (with `--branch`) into raw
 * entries. Ignored entries (`!`) are skipped; unknown headers are ignored
 * (forward compatible); a malformed entry throws PorcelainParseError (never a
 * partial lie).
 */
export function parsePorcelainEntries(stdout: string): PorcelainEntries {
  const records = stdout.split('\0');
  // Output ends with a NUL: the last element is empty.
  if (records.length > 0 && records[records.length - 1] === '') records.pop();

  let oid: string | null = null;
  let initial = false;
  let head: string | null = null;
  let upstream: string | null = null;
  let ab: { ahead: number; behind: number } | null = null;
  const entries: PorcelainEntry[] = [];

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] ?? '';
    if (record.startsWith('# ')) {
      const body = record.slice(2);
      const space = body.indexOf(' ');
      const key = space < 0 ? body : body.slice(0, space);
      const value = space < 0 ? '' : body.slice(space + 1);
      if (key === 'branch.oid') {
        if (value === '(initial)') initial = true;
        else oid = value;
      } else if (key === 'branch.head') {
        head = value;
      } else if (key === 'branch.upstream') {
        upstream = value;
      } else if (key === 'branch.ab') {
        const match = AB_PATTERN.exec(value);
        if (!match) throw new PorcelainParseError('Invalid branch.ab header');
        ab = { ahead: Number(match[1]), behind: Number(match[2]) };
      }
      continue;
    }

    const type = record.charAt(0);
    if (record.charAt(1) !== ' ') throw new PorcelainParseError('Unknown status entry');
    const rest = record.slice(2);

    if (type === '?') {
      if (rest.length === 0) throw new PorcelainParseError('Status entry without a path');
      entries.push({ type: 'untracked', path: rest });
    } else if (type === '!') {
      // ignored file (only with --ignored): never reported
    } else if (type === '1' || type === '2') {
      const { fields, path } = splitFields(rest, type === '1' ? ORDINARY_FIELDS - 1 : RENAME_FIELDS - 1);
      const { x, y } = parseXy(fields[0]);
      const tracked: TrackedFields = {
        x,
        y,
        sub: fields[1] ?? '',
        mH: fields[2] ?? '',
        mI: fields[3] ?? '',
        mW: fields[4] ?? '',
        hH: fields[5] ?? '',
        hI: fields[6] ?? '',
      };
      if (type === '2') {
        // The rename/copy source is the next NUL-separated field.
        index += 1;
        const source = records[index];
        if (source === undefined || source.length === 0) throw new PorcelainParseError('Rename without a source path');
        entries.push({ type: 'rename', path, originalPath: source, score: fields[7] ?? '', ...tracked });
      } else {
        entries.push({ type: 'ordinary', path, ...tracked });
      }
    } else if (type === 'u') {
      const { fields, path } = splitFields(rest, UNMERGED_FIELDS - 1);
      const { x, y } = parseXy(fields[0]);
      entries.push({
        type: 'unmerged',
        x,
        y,
        sub: fields[1] ?? '',
        m1: fields[2] ?? '',
        m2: fields[3] ?? '',
        m3: fields[4] ?? '',
        mW: fields[5] ?? '',
        h1: fields[6] ?? '',
        h2: fields[7] ?? '',
        h3: fields[8] ?? '',
        path,
      });
    } else {
      throw new PorcelainParseError('Unknown status entry');
    }
  }

  if (head === null) throw new PorcelainParseError('Missing branch.head header (was --branch passed?)');
  const detached = head === '(detached)';
  const branch = detached ? null : head;
  let sync: GitSync;
  if (detached || upstream === null) sync = { state: 'none' };
  else if (ab === null) sync = { state: 'gone', upstream };
  else sync = { state: 'tracking', upstream, ahead: ab.ahead, behind: ab.behind };
  return { oid, branch, detached, initial, sync, entries };
}

/**
 * Parses NUL-terminated porcelain v2 output (with `--branch`) into the
 * GitStatus model (GitPanel, status bar). Ignored entries (`!`) are skipped;
 * unknown headers are ignored (forward compatible); a malformed entry throws
 * PorcelainParseError (never a partial lie).
 */
export function parsePorcelainV2(stdout: string, maxFiles: number): PorcelainStatus {
  if (!Number.isInteger(maxFiles) || maxFiles < 0) throw new RangeError('maxFiles must be a non-negative integer');
  const parsed = parsePorcelainEntries(stdout);

  const counts: GitCounts = { changed: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
  const files: GitFileChange[] = [];
  let total = 0;
  const push = (file: GitFileChange): void => {
    total += 1;
    if (files.length < maxFiles) files.push(file);
  };

  for (const entry of parsed.entries) {
    if (entry.type === 'untracked') {
      counts.untracked += 1;
      push({ path: entry.path, originalPath: null, kind: 'untracked', staged: false, unstaged: false });
    } else if (entry.type === 'unmerged') {
      counts.changed += 1;
      counts.conflicted += 1;
      // A conflict is neither "staged" nor "unstaged": it is reported by its kind.
      push({ path: entry.path, originalPath: null, kind: 'unmerged', staged: false, unstaged: false });
    } else {
      const staged = entry.x !== '.';
      const unstaged = entry.y !== '.';
      counts.changed += 1;
      if (staged) counts.staged += 1;
      if (unstaged) counts.unstaged += 1;
      const originalPath = entry.type === 'rename' ? entry.originalPath : null;
      push({ path: entry.path, originalPath, kind: kindOf(entry.x, entry.y), staged, unstaged });
    }
  }

  const { oid, branch, detached, initial, sync } = parsed;
  return { oid, branch, detached, initial, sync, counts, files, filesTruncated: total > files.length };
}

/** Abbreviated oid shown to the user (Git's default minimum length). */
export function abbreviateOid(oid: string | null): string | null {
  return oid === null ? null : oid.slice(0, 7);
}
