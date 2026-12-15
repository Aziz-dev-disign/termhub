/**
 * Agent Intelligence phase 3 — parser of a captured top-level `--help`.
 *
 * The help text is untrusted plain data: it is sanitized, bounded
 * (HELP_PARSE_* constants) and read as a table, never interpreted. Two
 * layouts are understood:
 * - commander (Claude Code): `  -r, --resume [value]   description` with
 *   wrapped lines indented to the description column, or a long flag on its
 *   own line followed by its description indented by 6;
 * - clap (Codex): `  exec   Run ... [aliases: e]` subcommands, and options
 *   whose description starts on the NEXT line, indented further, possibly in
 *   several blank-separated paragraphs (only the first one is kept).
 *
 * Item lines are recognised by their indentation relative to the first item
 * of the section (at most 4 more columns: clap indents long-only options by
 * 6 where short ones are at 2); deeper lines are description continuations.
 */
import type { HelpOption, HelpSubcommand, HelpSurface } from '@termhub/shared/commands';
import {
  HELP_DESCRIPTION_MAX,
  HELP_PARSE_MAX_BYTES,
  HELP_PARSE_MAX_ITEMS,
  HELP_PARSE_MAX_LINE_CHARS,
  HELP_PARSE_MAX_LINES,
} from '@termhub/shared/constants';
import { stripAnsi } from '../process';

/** C0/C1 controls except \t and \n, bidi embeddings/overrides/isolates and directional marks. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g;

/**
 * Removes ANSI sequences, then every other control character (tab and newline
 * kept) and bidi controls; CRLF and lone CR become LF.
 */
export function sanitizeHelpText(text: string): string {
  return stripAnsi(text).replace(/\r\n?/g, '\n').replace(UNSAFE_CHARS, '');
}

/** Items may be indented at most this many columns more than the section's first item. */
const ITEM_INDENT_SLACK = 4;
/** The first item of a section must start within this indentation. */
const MAX_FIRST_ITEM_INDENT = 8;
/** Share of unsafe characters (or U+FFFD) above which the text is treated as binary. */
const BINARY_RATIO = 0.1;

const OPTION_FLAG = String.raw`-{1,2}[A-Za-z0-9?][A-Za-z0-9_.-]*`;
/** `-c, --config <key=value>`, `--allowedTools, --allowed-tools <tools...>`, `-i, --image <FILE>...`, `--debug=<x>`. */
const OPTION_SPEC = new RegExp(String.raw`^(${OPTION_FLAG}(?:,\s*${OPTION_FLAG})*)(?:[ =]([<[A-Z].*))?$`);
const COMMAND_WORD = String.raw`[a-z0-9][a-z0-9_-]*`;
/** `plugin|plugins`, `attach <id|name>`, `import [options] [source]`, `exec, e`. */
const COMMAND_SPEC = new RegExp(String.raw`^(${COMMAND_WORD}(?:(?:\||,\s*)${COMMAND_WORD})*)(?:\s+([<[].*))?$`);
const ALIASES = /\[aliases?:\s*([^\]]*)\]/gi;
const EXPERIMENTAL = /^\[experimental\]\s*/i;
/** End of the first sentence: a period followed by a capitalised word (`e.g.` / `i.e.` excepted). */
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|etc|vs))\.(?=\s+[A-Z])/;

type SectionKind = 'options' | 'commands';

interface Line {
  indent: number;
  text: string;
}

interface RawItem {
  kind: SectionKind;
  spec: string;
  /** Description lines, a `null` marking a blank line (paragraph break). */
  lines: Array<string | null>;
}

const EMPTY = (state: HelpSurface['state']): HelpSurface => ({ state, options: [], subcommands: [] });

/** Keeps at most `max` UTF-8 bytes (whole characters). */
function cutToBytes(text: string, max: number): { text: string; cut: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= max) return { text, cut: false };
  // Every UTF-16 code unit encodes to at least one byte: `max` units cover `max` bytes.
  const bytes = Buffer.from(text.slice(0, max), 'utf8').subarray(0, max);
  // Drop a possibly split multi-byte character at the cut.
  return { text: bytes.toString('utf8').replace(/�$/, ''), cut: true };
}

function looksBinary(raw: string): boolean {
  if (raw.includes('\u0000')) return true;
  const visible = stripAnsi(raw);
  if (visible.length === 0) return false;
  let bad = 0;
  for (const char of visible) {
    const code = char.codePointAt(0) ?? 0;
    const control = (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || (code >= 0x7f && code <= 0x9f);
    if (control || code === 0xfffd) bad += 1;
  }
  return bad / visible.length > BINARY_RATIO;
}

function expandTabs(line: string): string {
  if (!line.includes('\t')) return line;
  let out = '';
  for (const char of line) {
    out += char === '\t' ? ' '.repeat(8 - (out.length % 8)) : char;
  }
  return out;
}

function sectionKindOf(header: string): SectionKind | 'other' {
  const name = header.toLowerCase();
  if (/\boptions?\b|\bflags?\b/.test(name)) return 'options';
  if (/\b(?:sub)?commands?\b/.test(name)) return 'commands';
  return 'other';
}

/** Splits `spec   inline description` at the first run of 2+ spaces. */
function splitColumns(text: string): { spec: string; inline: string | null } {
  const gap = /\s{2,}/.exec(text);
  if (!gap) return { spec: text, inline: null };
  return { spec: text.slice(0, gap.index), inline: text.slice(gap.index + gap[0].length) };
}

function isItemSpec(kind: SectionKind, spec: string): boolean {
  return kind === 'options' ? OPTION_SPEC.test(spec) : COMMAND_SPEC.test(spec);
}

function clip(text: string): string {
  if (text.length <= HELP_DESCRIPTION_MAX) return text;
  return `${text.slice(0, HELP_DESCRIPTION_MAX - 1).trimEnd()}…`;
}

/** First paragraph, joined, first sentence, `[aliases: …]` removed. */
function describe(lines: ReadonlyArray<string | null>): { description: string; experimental: boolean } {
  const paragraph: string[] = [];
  for (const line of lines) {
    if (line === null) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(line);
  }
  let text = paragraph.join(' ').replace(ALIASES, ' ').replace(/\s+/g, ' ').trim();
  const experimental = EXPERIMENTAL.test(text);
  text = text.replace(EXPERIMENTAL, '');
  const end = SENTENCE_END.exec(text);
  if (end) text = text.slice(0, end.index + 1);
  return { description: clip(text.trim()), experimental };
}

function aliasesIn(lines: ReadonlyArray<string | null>): string[] {
  const found: string[] = [];
  for (const line of lines) {
    if (line === null) continue;
    for (const match of line.matchAll(ALIASES)) {
      for (const alias of (match[1] ?? '').split(',')) {
        const name = alias.trim();
        if (new RegExp(`^${COMMAND_WORD}$`).test(name)) found.push(name);
      }
    }
  }
  return found;
}

function toOption(item: RawItem): HelpOption | null {
  const match = OPTION_SPEC.exec(item.spec);
  if (!match) return null;
  const flags = (match[1] ?? '').split(',').map((flag) => flag.trim());
  const longs = flags.filter((flag) => flag.startsWith('--'));
  const shorts = flags.filter((flag) => !flag.startsWith('--'));
  // Canonical spelling = the last long flag (commander/clap list it last);
  // the alternative is a single-dash flag, else the first long (`--bg, --background`).
  const long = longs.at(-1) ?? shorts[0];
  if (long === undefined) return null;
  const short = longs.length > 0 ? (shorts[0] ?? (longs.length > 1 ? (longs[0] ?? null) : null)) : null;
  const { description } = describe(item.lines);
  return { long, short, argument: match[2]?.trim() || null, description };
}

function toSubcommand(item: RawItem): HelpSubcommand | null {
  const match = COMMAND_SPEC.exec(item.spec);
  if (!match) return null;
  const names = (match[1] ?? '').split(/\||,\s*/).map((name) => name.trim());
  const name = names[0];
  if (name === undefined) return null;
  const aliases = [...new Set([...names.slice(1), ...aliasesIn(item.lines)])].filter((alias) => alias !== name);
  const { description, experimental } = describe(item.lines);
  return { name, aliases, argument: match[2]?.trim() || null, description, experimental };
}

/**
 * Parses an already captured top-level `--help`. Never throws.
 * - `null` → `unavailable`;
 * - binary-looking input, no Options/Commands section, or no item → `unparsed`;
 * - input over HELP_PARSE_MAX_BYTES or HELP_PARSE_MAX_LINES, or more than
 *   HELP_PARSE_MAX_ITEMS items (options + subcommands) → `truncated` (the kept
 *   prefix is parsed);
 * - lines longer than HELP_PARSE_MAX_LINE_CHARS are skipped (not a table row).
 */
export function parseHelp(text: string | null): HelpSurface {
  if (text === null) return EMPTY('unavailable');
  try {
    return parseBounded(text);
  } catch {
    return EMPTY('unparsed');
  }
}

function parseBounded(input: string): HelpSurface {
  const bytes = cutToBytes(input, HELP_PARSE_MAX_BYTES);
  let truncated = bytes.cut;
  if (looksBinary(bytes.text)) return EMPTY('unparsed');
  let rawLines = sanitizeHelpText(bytes.text).split('\n');
  if (bytes.cut) rawLines = rawLines.slice(0, -1); // the last line may be cut mid-row
  if (rawLines.length > HELP_PARSE_MAX_LINES) {
    rawLines = rawLines.slice(0, HELP_PARSE_MAX_LINES);
    truncated = true;
  }

  const items: RawItem[] = [];
  let section: SectionKind | 'other' | null = null;
  let baseIndent: number | null = null;
  let current: RawItem | null = null;
  let sawSection = false;
  let itemLimitHit = false;

  for (const raw of rawLines) {
    if (raw.length > HELP_PARSE_MAX_LINE_CHARS) continue;
    const expanded = expandTabs(raw).trimEnd();
    if (expanded.length === 0) {
      current?.lines.push(null);
      continue;
    }
    const line: Line = { indent: expanded.length - expanded.trimStart().length, text: expanded.trimStart() };
    if (line.indent === 0) {
      // Top-level line: a section header (`Options:`) or prose ending the section.
      current = null;
      baseIndent = null;
      const header = /^([A-Za-z][A-Za-z ]{0,40}):$/.exec(line.text);
      section = header ? sectionKindOf(header[1] ?? '') : null;
      if (section === 'options' || section === 'commands') sawSection = true;
      continue;
    }
    if (section !== 'options' && section !== 'commands') continue;

    const { spec, inline } = splitColumns(line.text);
    const canStart = baseIndent === null ? line.indent <= MAX_FIRST_ITEM_INDENT : line.indent <= baseIndent + ITEM_INDENT_SLACK;
    if (canStart && isItemSpec(section, spec)) {
      if (items.length >= HELP_PARSE_MAX_ITEMS) {
        itemLimitHit = true;
        current = null;
        continue;
      }
      baseIndent ??= line.indent;
      current = { kind: section, spec, lines: inline === null ? [] : [inline] };
      items.push(current);
      continue;
    }
    current?.lines.push(line.text);
  }

  const options: HelpOption[] = [];
  const subcommands: HelpSubcommand[] = [];
  const seenOptions = new Set<string>();
  const seenCommands = new Set<string>();
  for (const item of items) {
    if (item.kind === 'options') {
      const option = toOption(item);
      if (option && !seenOptions.has(option.long)) {
        seenOptions.add(option.long);
        options.push(option);
      }
    } else {
      const subcommand = toSubcommand(item);
      if (subcommand && !seenCommands.has(subcommand.name)) {
        seenCommands.add(subcommand.name);
        subcommands.push(subcommand);
      }
    }
  }
  if (!sawSection || (options.length === 0 && subcommands.length === 0)) return EMPTY('unparsed');
  return { state: truncated || itemLimitHit ? 'truncated' : 'ok', options, subcommands };
}
