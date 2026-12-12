import type { DiffHunk, DiffLine } from '@termhub/shared';
import { MAX_DIFF_LINE_CHARS, MAX_DIFF_LINES } from '@termhub/shared/constants';

export interface PatchLimits {
  /** Lines returned (all hunks); beyond it `truncated`. Default MAX_DIFF_LINES. */
  maxLines?: number;
  /** Characters kept per line; longer lines are `cut`. Default MAX_DIFF_LINE_CHARS. */
  maxLineChars?: number;
}

export interface PatchOptions extends PatchLimits {
  /**
   * `copy-destination`: keep only the file sections that are a copy (`copy
   * from` header) or a new file. The diff of a copy needs its source in the
   * pathspec, so git also prints the source's own modification: it is not
   * part of the copy entry.
   */
  sections?: 'all' | 'copy-destination';
}

export interface ParsedPatch {
  /** `Binary files … differ` seen: no hunk is meaningful. */
  binary: boolean;
  hunks: DiffHunk[];
  /** `old mode` / `new mode` pair (permission or type change without content). */
  modeChange: { from: string; to: string } | null;
  /** A side is a symbolic link (mode 120000). */
  symlink: boolean;
  truncated: boolean;
  encoding: 'utf8' | 'lossy';
}

export class PatchParseError extends Error {
  override readonly name = 'PatchParseError';
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const MODE_LINE = /^(old|new) mode ([0-7]{6})$/;
const SYMLINK_LINE = /^(?:(?:old|new|new file|deleted file) mode 120000|index [0-9a-f]+\.\.[0-9a-f]+ 120000)$/;

/** UTF-8 decode; invalid sequences are replaced and reported as `lossy`. */
export function decodeUtf8(input: Buffer | string): { text: string; encoding: 'utf8' | 'lossy' } {
  if (typeof input === 'string') return { text: input, encoding: 'utf8' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input), encoding: 'utf8' };
  } catch {
    return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(input), encoding: 'lossy' };
  }
}

/** Cuts `text` to `max` UTF-16 units without splitting a surrogate pair. */
function cutText(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), cut: true };
}

class LineSink {
  private count = 0;
  truncated = false;
  constructor(
    private readonly maxLines: number,
    private readonly maxLineChars: number,
  ) {}

  /** The cap is reached: any further line would be dropped. */
  get full(): boolean {
    return this.count >= this.maxLines;
  }

  /** False when the line cap is reached (the line is dropped and the result truncated). */
  accept(): boolean {
    if (this.count >= this.maxLines) {
      this.truncated = true;
      return false;
    }
    this.count += 1;
    return true;
  }

  line(t: ' ' | '+' | '-', oldNo: number | null, newNo: number | null, raw: string): DiffLine {
    const { text, cut } = cutText(raw, this.maxLineChars);
    return cut ? { t, old: oldNo, new: newNo, text, cut: true } : { t, old: oldNo, new: newNo, text };
  }

  header(raw: string): string {
    return cutText(raw, this.maxLineChars).text;
  }
}

/**
 * Parses the output of `git diff --no-color` for ONE entry (one or two file
 * sections: a type change is a deletion plus an addition).
 *
 * File headers (`diff --git`, `---`, `+++`, `index`, rename / copy lines) are
 * NOT interpreted, so diff.noprefix / mnemonicPrefix / srcPrefix and quoting do
 * not matter; only `@@` hunks, `Binary files … differ`, `old mode` /
 * `new mode` and the 120000 (symlink) mode are read. A hunk is consumed by its
 * line counts. Anything unexpected throws PatchParseError: never a partial lie.
 */
export function parseUnifiedPatch(input: Buffer | string, limits: PatchOptions = {}): ParsedPatch {
  const { text, encoding } = decodeUtf8(input);
  const sink = new LineSink(limits.maxLines ?? MAX_DIFF_LINES, limits.maxLineChars ?? MAX_DIFF_LINE_CHARS);
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();

  const hunks: DiffHunk[] = [];
  let binary = false;
  let symlink = false;
  let modeFrom: string | null = null;
  let modeTo: string | null = null;
  let sawFileHeader = false;
  let current: DiffHunk | null = null;
  let remainingOld = 0;
  let remainingNew = 0;
  let oldNo = 0;
  let newNo = 0;
  let afterHunkLine = false;
  let selected = true;
  const copiesOnly = limits.sections === 'copy-destination';

  const pushLine = (line: DiffLine): void => {
    if (current && sink.accept()) current.lines.push(line);
  };

  for (const line of lines) {
    if (remainingOld > 0 || remainingNew > 0) {
      const marker = line.length === 0 ? ' ' : line.charAt(0);
      const body = line.slice(1);
      if (marker === ' ') {
        // An empty line is an empty context line (diff.suppressBlankEmpty).
        if (remainingOld === 0 || remainingNew === 0) throw new PatchParseError('Hunk counts mismatch');
        pushLine(sink.line(' ', oldNo, newNo, body));
        oldNo += 1;
        newNo += 1;
        remainingOld -= 1;
        remainingNew -= 1;
      } else if (marker === '-') {
        if (remainingOld === 0) throw new PatchParseError('Hunk counts mismatch');
        pushLine(sink.line('-', oldNo, null, body));
        oldNo += 1;
        remainingOld -= 1;
      } else if (marker === '+') {
        if (remainingNew === 0) throw new PatchParseError('Hunk counts mismatch');
        pushLine(sink.line('+', null, newNo, body));
        newNo += 1;
        remainingNew -= 1;
      } else if (marker === '\\') {
        if (!afterHunkLine) throw new PatchParseError('Misplaced no-newline marker');
        pushLine({ t: '\\', text: sink.header(line.slice(2)) });
      } else {
        throw new PatchParseError('Unexpected line inside a hunk');
      }
      afterHunkLine = marker !== '\\';
      continue;
    }

    if (line.startsWith('\\')) {
      // "\ No newline at end of file" right after the last line of a hunk.
      if (!afterHunkLine) throw new PatchParseError('Misplaced no-newline marker');
      pushLine({ t: '\\', text: sink.header(line.slice(2)) });
      afterHunkLine = false;
      continue;
    }
    afterHunkLine = false;

    if (line.startsWith('@@')) {
      const match = HUNK_HEADER.exec(line);
      if (!match || !sawFileHeader) throw new PatchParseError('Invalid hunk header');
      const oldStart = Number(match[1]);
      const oldLines = match[2] === undefined ? 1 : Number(match[2]);
      const newStart = Number(match[3]);
      const newLines = match[4] === undefined ? 1 : Number(match[4]);
      if (oldLines === 0 && newLines === 0) throw new PatchParseError('Empty hunk');
      current = { header: sink.header(line), oldStart, oldLines, newStart, newLines, lines: [] };
      if (!selected) {
        current = null;
      } else if (sink.full) {
        sink.truncated = true;
        current = null;
      } else {
        hunks.push(current);
      }
      remainingOld = oldLines;
      remainingNew = newLines;
      oldNo = oldStart;
      newNo = newStart;
      continue;
    }

    if (line.startsWith('diff ')) {
      sawFileHeader = true;
      current = null;
      selected = !copiesOnly;
      continue;
    }
    if (!sawFileHeader) throw new PatchParseError('Output does not start with a file header');
    if (copiesOnly && (line.startsWith('copy from ') || line.startsWith('new file mode '))) selected = true;
    if (!selected) continue;

    // Extended header lines of the current file section.
    if (line.startsWith('Binary files ') && line.endsWith(' differ')) {
      binary = true;
      continue;
    }
    if (SYMLINK_LINE.test(line)) symlink = true;
    const mode = MODE_LINE.exec(line);
    if (mode) {
      if (mode[1] === 'old') modeFrom = mode[2] ?? null;
      else modeTo = mode[2] ?? null;
    }
    // Other header lines (---, +++, index, rename/copy/similarity...) are ignored on purpose.
  }

  if (remainingOld > 0 || remainingNew > 0) throw new PatchParseError('Truncated hunk');

  return {
    binary,
    hunks: binary ? [] : hunks,
    modeChange: modeFrom !== null && modeTo !== null ? { from: modeFrom, to: modeTo } : null,
    symlink,
    truncated: sink.truncated,
    encoding,
  };
}

/** Git's heuristic: a NUL byte in the first 8000 bytes means binary. */
export function looksBinary(data: Buffer): boolean {
  return data.subarray(0, 8000).includes(0);
}

/**
 * Synthetic diff of a new (untracked) file: one hunk, every line added.
 * `partialRead`: only the beginning of the file was read; the trailing
 * partial line is dropped and the result is truncated.
 */
export function buildAddedFileDiff(
  data: Buffer,
  partialRead: boolean,
  limits: PatchLimits = {},
): { hunks: DiffHunk[]; truncated: boolean; encoding: 'utf8' | 'lossy' } {
  let bytes = data;
  if (partialRead) {
    const lastNewline = bytes.lastIndexOf(0x0a);
    if (lastNewline >= 0) bytes = bytes.subarray(0, lastNewline + 1);
  }
  const { text, encoding } = decodeUtf8(bytes);
  if (text.length === 0) return { hunks: [], truncated: partialRead, encoding };
  const sink = new LineSink(limits.maxLines ?? MAX_DIFF_LINES, limits.maxLineChars ?? MAX_DIFF_LINE_CHARS);
  const content = text.split('\n');
  const endsWithNewline = content[content.length - 1] === '';
  if (endsWithNewline) content.pop();
  const count = content.length;
  const header = count === 1 ? '@@ -0,0 +1 @@' : `@@ -0,0 +1,${count} @@`;
  const hunk: DiffHunk = { header, oldStart: 0, oldLines: 0, newStart: 1, newLines: count, lines: [] };
  for (let index = 0; index < content.length; index += 1) {
    if (!sink.accept()) break;
    hunk.lines.push(sink.line('+', null, index + 1, content[index] ?? ''));
  }
  if (!endsWithNewline && !partialRead && sink.accept()) {
    hunk.lines.push({ t: '\\', text: 'No newline at end of file' });
  }
  return { hunks: [hunk], truncated: sink.truncated || partialRead, encoding };
}
