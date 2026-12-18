import {
  SHELL_HISTORY_MAX_COMMAND_CHARS,
  SHELL_HISTORY_MAX_CWD_CHARS,
  SHELL_HISTORY_MAX_ENTRIES,
  type ShellHistoryEntry,
} from '@termhub/shared';

/** Record and field separators written by the shell hook (control characters the hook strips from commands). */
export const RECORD_SEP = '\x1e';
export const FIELD_SEP = '\x1f';

export interface ParsedShellHistory {
  /** Most recent first. */
  entries: ShellHistoryEntry[];
  truncated: boolean;
}

/**
 * Parses the log written by the zsh hook:
 *   `S<US>epoch<US>cwd<US>command<RS>`  a command starts
 *   `E<US>epoch<US>exitCode<RS>`        the last started command ended
 * Tolerant: unknown or malformed records are skipped, so a partially written
 * tail never breaks the listing.
 */
export function parseShellHistory(text: string, max = SHELL_HISTORY_MAX_ENTRIES): ParsedShellHistory {
  const all: ShellHistoryEntry[] = [];
  let open: ShellHistoryEntry | null = null;
  let id = 0;
  for (const record of text.split(RECORD_SEP)) {
    const fields = record.replace(/^\n+/, '').split(FIELD_SEP);
    if (fields[0] === 'S' && fields.length >= 4) {
      const epoch = Number(fields[1]);
      const command = fields.slice(3).join(' ').slice(0, SHELL_HISTORY_MAX_COMMAND_CHARS);
      if (!Number.isFinite(epoch) || command.trim() === '') continue;
      open = {
        id: id++,
        command,
        cwd: (fields[2] ?? '').slice(0, SHELL_HISTORY_MAX_CWD_CHARS),
        startedAt: Math.round(epoch * 1000),
        endedAt: null,
        exitCode: null,
      };
      all.push(open);
    } else if (fields[0] === 'E' && fields.length >= 3 && open) {
      const epoch = Number(fields[1]);
      const code = Number(fields[2]);
      if (Number.isFinite(epoch) && Number.isInteger(code)) {
        open.endedAt = Math.round(epoch * 1000);
        open.exitCode = code;
      }
      open = null;
    }
  }
  const truncated = all.length > max;
  return { entries: all.slice(-max).reverse(), truncated };
}
