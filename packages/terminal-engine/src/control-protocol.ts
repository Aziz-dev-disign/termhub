/**
 * tmux control mode (`tmux -C`) protocol helpers. Pure functions/classes, no I/O.
 *
 * Stream format (tmux(1) CONTROL MODE): newline-terminated lines.
 *  - `%begin <time> <number> <flags>` ... `%end|%error <time> <number> <flags>`:
 *    one output block per command, in command order. Notifications never occur
 *    inside a block.
 *  - `%output <pane-id> <value>`: raw pane output; bytes < 0x20 and backslash
 *    are escaped as octal `\ooo`, other bytes (UTF-8 included) are raw.
 *  - `%exit [reason]`: the control client is about to exit.
 *  - other `%...` lines: notifications we ignore.
 */

export interface ControlBlock {
  number: number;
  /** true for %error. */
  error: boolean;
  /** Block body, UTF-8 decoded, lines joined with '\n' (no trailing newline). */
  text: string;
}

export interface ControlParserHandlers {
  onOutput(paneId: string, data: Buffer): void;
  onBlock(block: ControlBlock): void;
  onExit(reason: string | null): void;
  onNotification?(line: string): void;
}

const NEWLINE = 0x0a;
const BACKSLASH = 0x5c;

/** Decodes the value of a %output line (octal escapes -> bytes). */
export function decodeOutputValue(value: Buffer): Buffer {
  if (!value.includes(BACKSLASH)) return value;
  const out = Buffer.allocUnsafe(value.length);
  let o = 0;
  for (let i = 0; i < value.length; i++) {
    const b = value[i] as number;
    if (b === BACKSLASH && i + 3 < value.length && isOctal(value[i + 1]) && isOctal(value[i + 2]) && isOctal(value[i + 3])) {
      out[o++] = (((value[i + 1] as number) - 48) << 6) | (((value[i + 2] as number) - 48) << 3) | ((value[i + 3] as number) - 48);
      i += 3;
    } else {
      out[o++] = b;
    }
  }
  return out.subarray(0, o);
}

function isOctal(b: number | undefined): boolean {
  return b !== undefined && b >= 48 && b <= 55;
}

/**
 * Incremental parser of the control client's stdout. Handles lines split
 * across chunks; works on bytes (a UTF-8 character is never split by the line
 * splitter since 0x0a never occurs inside a multibyte sequence).
 */
export class ControlModeParser {
  private carry: Buffer = Buffer.alloc(0);
  private block: { header: string; number: number; lines: Buffer[] } | null = null;

  constructor(private readonly handlers: ControlParserHandlers) {}

  feed(chunk: Buffer): void {
    const data = this.carry.length > 0 ? Buffer.concat([this.carry, chunk]) : chunk;
    let start = 0;
    for (;;) {
      const nl = data.indexOf(NEWLINE, start);
      if (nl < 0) break;
      this.line(data.subarray(start, nl));
      start = nl + 1;
    }
    this.carry = start < data.length ? Buffer.from(data.subarray(start)) : Buffer.alloc(0);
  }

  private line(raw: Buffer): void {
    if (this.block) {
      // Only the exact matching guard line ends the block (same time/number/flags).
      if (raw.length > 0 && raw[0] === 0x25 /* % */) {
        const text = raw.toString('latin1');
        const guard = /^%(end|error) (\S+ \S+ \S+)$/.exec(text);
        if (guard && guard[2] === this.block.header) {
          const block = this.block;
          this.block = null;
          this.handlers.onBlock({
            number: block.number,
            error: guard[1] === 'error',
            text: Buffer.concat(joinLines(block.lines)).toString('utf8'),
          });
          return;
        }
      }
      this.block.lines.push(Buffer.from(raw));
      return;
    }
    if (raw.length === 0 || raw[0] !== 0x25) return; // stray line outside a block
    if (startsWith(raw, '%output ')) {
      const paneEnd = raw.indexOf(0x20, 8);
      if (paneEnd < 0) return;
      const paneId = raw.subarray(8, paneEnd).toString('latin1');
      this.handlers.onOutput(paneId, decodeOutputValue(raw.subarray(paneEnd + 1)));
      return;
    }
    const text = raw.toString('utf8');
    const begin = /^%begin ((\S+) (\d+) (\S+))$/.exec(text);
    if (begin) {
      this.block = { header: begin[1] as string, number: Number(begin[3]), lines: [] };
      return;
    }
    if (text === '%exit' || text.startsWith('%exit ')) {
      this.handlers.onExit(text.length > 6 ? text.slice(6) : null);
      return;
    }
    this.handlers.onNotification?.(text);
  }
}

function startsWith(buf: Buffer, prefix: string): boolean {
  if (buf.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (buf[i] !== prefix.charCodeAt(i)) return false;
  return true;
}

function joinLines(lines: Buffer[]): Buffer[] {
  const parts: Buffer[] = [];
  lines.forEach((l, i) => {
    if (i > 0) parts.push(Buffer.from('\n'));
    parts.push(l);
  });
  return parts;
}

/** Max input bytes per `send-keys -H` command (~3 chars per byte on the command line). */
export const SEND_KEYS_CHUNK_BYTES = 2048;

/**
 * Turns input bytes into `send-keys -H -t <target> xx xx ...` command lines.
 * -H sends each byte literally to the pane (no key-name parsing, no key
 * tables), so Ctrl+B (0x02), Ctrl+C (0x03), ESC sequences and UTF-8 bytes reach
 * the program unchanged.
 */
export function buildSendKeysCommands(target: string, data: Buffer, chunkBytes = SEND_KEYS_CHUNK_BYTES): string[] {
  const commands: string[] = [];
  for (let offset = 0; offset < data.length; offset += chunkBytes) {
    const chunk = data.subarray(offset, offset + chunkBytes);
    let hex = '';
    for (const b of chunk) hex += (hex ? ' ' : '') + (b < 16 ? '0' : '') + b.toString(16);
    commands.push(`send-keys -H -t ${target} ${hex}`);
  }
  return commands;
}

/**
 * Replies the renderer's terminal emulator sends for queries that tmux's own
 * pane emulator ALREADY answers (measured with tmux 3.8: DA1, DA2, DSR, CPR,
 * XTVERSION, DECRQM, CSI 14t/18t, DECRQSS). With raw passthrough both would
 * answer and the program would read a duplicate reply as typed input.
 * OSC 10/11 colour replies are NOT listed: tmux does not answer those for a
 * control client, the renderer must.
 */
const REPLY_PATTERNS: readonly RegExp[] = [
  /^\x1b\[\?[\d;]*c/, // DA1 reply
  /^\x1b\[>[\d;]*c/, // DA2 reply
  /^\x1b\[[03]n/, // DSR status reply
  /^\x1b\[\??\d+;\d+\$y/, // DECRPM (DECRQM reply)
  /^\x1b\[[48];\d+;\d+t/, // CSI 14t / 18t reply
  /^\x1bP>\|[^\x1b]*\x1b\\/, // XTVERSION reply
  /^\x1bP[01]\$r[^\x1b]*\x1b\\/, // DECRQSS reply
];
/** CPR `ESC[row;colR`; `ESC[1;<2-16>R` is also modified F3, so it is kept. */
const CPR = /^\x1b\[(\d+);(\d+)R/;

/**
 * Returns '' when `data` consists ONLY of terminal replies to queries tmux
 * answers itself, else `data` unchanged (user input is never altered).
 */
export function dropDuplicateTerminalReplies(data: string): string {
  if (data.length === 0 || data.charCodeAt(0) !== 0x1b) return data;
  let rest = data;
  while (rest.length > 0) {
    let matched: string | null = null;
    for (const pattern of REPLY_PATTERNS) {
      const m = pattern.exec(rest);
      if (m) {
        matched = m[0];
        break;
      }
    }
    if (!matched) {
      const cpr = CPR.exec(rest);
      if (cpr && !(cpr[1] === '1' && Number(cpr[2]) >= 2 && Number(cpr[2]) <= 16)) matched = cpr[0];
    }
    if (!matched) return data;
    rest = rest.slice(matched.length);
  }
  return '';
}
