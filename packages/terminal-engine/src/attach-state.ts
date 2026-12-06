import { decodeOutputValue } from './control-protocol';

/**
 * Attach-time reconstruction of a pane into a FRESH renderer terminal.
 *
 * The snapshot is ONE command line sent on the control channel; tmux runs a
 * command list atomically (no pane output is processed between its commands),
 * and every %output for data parsed before the snapshot is queued BEFORE the
 * snapshot's %begin. So: %output received before the snapshot blocks is
 * already contained in the snapshot (dropped), %output after it is new.
 */

/** Format fields, in order. All are simple tokens (no separator inside). */
const STATE_FIELDS = [
  'pane_id',
  'history_size',
  'pane_width',
  'pane_height',
  'alternate_on',
  'alternate_saved_x',
  'alternate_saved_y',
  'cursor_x',
  'cursor_y',
  'cursor_flag',
  'insert_flag',
  'keypad_cursor_flag',
  'keypad_flag',
  'wrap_flag',
  'origin_flag',
  'scroll_region_upper',
  'scroll_region_lower',
  'mouse_standard_flag',
  'mouse_button_flag',
  'mouse_all_flag',
  'mouse_sgr_flag',
  'mouse_utf8_flag',
  'bracket_paste_flag',
  'cursor_shape',
  'cursor_blinking',
] as const;

type StateField = (typeof STATE_FIELDS)[number];
export type PaneState = Record<StateField, string>;

const SEP = '|';

/** Number of output blocks produced by snapshotCommand(). */
export const SNAPSHOT_BLOCKS = 5;

export function snapshotCommand(target: string, historyLines: number): string {
  const format = STATE_FIELDS.map((f) => `#{${f}}`).join(SEP);
  const start = Math.max(1, historyLines);
  return [
    `display-message -p -t ${target} '${format}'`,
    // History above the visible area, wrapped lines joined (re-wrapped by the renderer).
    `capture-pane -p -e -J -t ${target} -S -${start} -E -1`,
    // Current visible screen (the alternate screen when alternate_on), exact rows.
    `capture-pane -p -e -N -t ${target}`,
    // Saved normal screen while the alternate screen is on (-q: empty otherwise).
    `capture-pane -p -e -N -a -q -t ${target}`,
    // Incomplete escape sequence pending in tmux's parser (octal-escaped).
    `capture-pane -p -P -C -t ${target}`,
  ].join(' ; ');
}

export function parsePaneState(text: string): PaneState {
  const fields = text.replace(/\n$/, '').split(SEP);
  if (fields.length !== STATE_FIELDS.length) {
    throw new Error(`Unexpected pane state: ${JSON.stringify(text)}`);
  }
  const state = {} as PaneState;
  STATE_FIELDS.forEach((f, i) => {
    state[f] = fields[i] as string;
  });
  return state;
}

export interface PaneSnapshot {
  state: PaneState;
  /** capture-pane -J of the history (only meaningful if history_size > 0). */
  history: string;
  visible: string;
  savedNormal: string;
  pendingEscapes: string;
}

function lines(text: string, max?: number): string[] {
  if (text.length === 0) return [];
  const out = text.split('\n');
  return max === undefined ? out : out.slice(0, max);
}

const ESC = '\x1b';
const n = (v: string): number => Number(v) || 0;
const on = (v: string): boolean => v === '1';

/**
 * Whether a trailing space would be visibly different from an empty cell under
 * the SGR state at the end of `prefix` (background, reverse, underline,
 * strike-through, overline). Foreground/bold/italic don't show on a space.
 */
function spacesVisible(prefix: string): boolean {
  let bg = false;
  let reverse = false;
  let underline = false;
  let strike = false;
  let overline = false;
  for (const match of prefix.matchAll(/\x1b\[([0-9;:]*)m/g)) {
    const params = (match[1] ?? '').split(';');
    for (let i = 0; i < params.length; i++) {
      const raw = params[i] ?? '';
      const code = Number(raw.split(':')[0] || '0');
      if (code === 0) bg = reverse = underline = strike = overline = false;
      else if (code === 4 || code === 21) underline = raw !== '4:0';
      else if (code === 24) underline = false;
      else if (code === 7) reverse = true;
      else if (code === 27) reverse = false;
      else if (code === 9) strike = true;
      else if (code === 29) strike = false;
      else if (code === 53) overline = true;
      else if (code === 55) overline = false;
      else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) bg = true;
      else if (code === 49) bg = false;
      else if (code === 48) {
        bg = true;
        if (!raw.includes(':')) i += params[i + 1] === '5' ? 2 : params[i + 1] === '2' ? 4 : 0;
      } else if (code === 38 && !raw.includes(':')) {
        i += params[i + 1] === '5' ? 2 : params[i + 1] === '2' ? 4 : 0; // skip fg sub-params
      }
    }
  }
  return bg || reverse || underline || strike || overline;
}

/**
 * `capture-pane -N` keeps trailing spaces (needed for attribute-carrying
 * blanks such as a TUI status bar). Plain trailing spaces would otherwise be
 * written as real space cells, unlike live output: they would break
 * whole-line search (`^text$`) and leak into copied text. Drop them when they
 * carry no visible attribute; empty cells render identically.
 */
export function trimInvisibleTrailingSpaces(row: string): string {
  const trimmed = row.replace(/ +$/, '');
  if (trimmed.length === row.length) return row;
  return spacesVisible(trimmed) ? row : trimmed;
}

function drawRows(rows: string[], height: number): string {
  let out = `${ESC}[0m`;
  rows.slice(0, height).forEach((raw, r) => {
    const row = trimInvisibleTrailingSpaces(raw);
    if (row.length > 0) out += `${ESC}[${r + 1};1H${row}`;
  });
  return `${out}${ESC}[0m`;
}

function cup(row: number, col: number): string {
  return `${ESC}[${row + 1};${col + 1}H`;
}

function cursorStyle(shape: string, blinking: boolean): string {
  switch (shape) {
    case 'block':
      return `${ESC}[${blinking ? 1 : 2} q`;
    case 'underline':
      return `${ESC}[${blinking ? 3 : 4} q`;
    case 'bar':
      return `${ESC}[${blinking ? 5 : 6} q`;
    default:
      return '';
  }
}

/**
 * Builds the first chunk of a client's stream. Assumes the renderer terminal is
 * fresh (or reset) and has the client's size (`rows`).
 *  1. History prefill: history lines + `rows` CRLFs (scrolls every history row,
 *     and no blank row, into the scrollback) + cursor home.
 *  2. Normal screen rows (the saved normal screen when the alternate screen is
 *     on), drawn with absolute positioning (each captured line is self-contained
 *     in attributes).
 *  3. If alternate_on: cursor at the saved normal position, DECSET 1049 (saves
 *     it, switches to the alternate buffer), alternate rows.
 *  4. Modes: scroll region, origin, cursor position, insert, autowrap, DECCKM,
 *     DECKPAM, mouse tracking + encodings, bracketed paste, cursor style and
 *     visibility; then any incomplete escape sequence pending in tmux's parser,
 *     so the next live bytes complete it exactly as in the pane.
 * Not exposed by tmux (not restored): the current SGR pen, character sets
 * (G0/G1, e.g. DEC line drawing), focus-event mode (1004), DECSC saved cursor
 * of the normal screen, pending-wrap state, tab stops, extended-keys modes.
 */
export function buildAttachSequence(snapshot: PaneSnapshot, options: { includeHistory: boolean; rows: number }): string {
  const s = snapshot.state;
  const height = n(s.pane_height) || options.rows;
  const alternate = on(s.alternate_on);
  let out = '';

  if (options.includeHistory && n(s.history_size) > 0) {
    const history = lines(snapshot.history);
    if (history.length > 0) out += `${history.join('\r\n')}${ESC}[0m${'\r\n'.repeat(options.rows)}${ESC}[H`;
  }

  out += drawRows(lines(alternate ? snapshot.savedNormal : snapshot.visible), height);
  if (alternate) {
    out += cup(n(s.alternate_saved_y), n(s.alternate_saved_x));
    out += `${ESC}[?1049h`;
    out += drawRows(lines(snapshot.visible), height);
  }

  const upper = n(s.scroll_region_upper);
  const lower = s.scroll_region_lower === '' ? height - 1 : n(s.scroll_region_lower);
  if (upper !== 0 || lower !== height - 1) out += `${ESC}[${upper + 1};${lower + 1}r`;
  const origin = on(s.origin_flag);
  if (origin) out += `${ESC}[?6h`;
  const cx = Math.min(n(s.cursor_x), Math.max(0, n(s.pane_width) - 1));
  const cy = n(s.cursor_y);
  out += cup(origin ? cy - upper : cy, cx);

  if (on(s.insert_flag)) out += `${ESC}[4h`;
  if (s.wrap_flag === '0') out += `${ESC}[?7l`;
  if (on(s.keypad_cursor_flag)) out += `${ESC}[?1h`;
  if (on(s.keypad_flag)) out += `${ESC}=`;
  if (on(s.mouse_standard_flag)) out += `${ESC}[?1000h`;
  if (on(s.mouse_button_flag)) out += `${ESC}[?1002h`;
  if (on(s.mouse_all_flag)) out += `${ESC}[?1003h`;
  if (on(s.mouse_utf8_flag)) out += `${ESC}[?1005h`;
  if (on(s.mouse_sgr_flag)) out += `${ESC}[?1006h`;
  if (on(s.bracket_paste_flag)) out += `${ESC}[?2004h`;
  out += cursorStyle(s.cursor_shape, on(s.cursor_blinking));
  if (s.cursor_flag === '0') out += `${ESC}[?25l`;

  if (snapshot.pendingEscapes.length > 0) {
    out += decodeOutputValue(Buffer.from(snapshot.pendingEscapes.replace(/\n$/, ''), 'utf8')).toString('utf8');
  }
  return out;
}
