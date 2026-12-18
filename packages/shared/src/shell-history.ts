import { z } from 'zod';

/** Entries returned per request (most recent first). */
export const SHELL_HISTORY_MAX_ENTRIES = 300;
/** Longest command text kept per entry. */
export const SHELL_HISTORY_MAX_COMMAND_CHARS = 4000;
/** Longest working directory kept per entry. */
export const SHELL_HISTORY_MAX_CWD_CHARS = 1024;

export const ShellHistoryListRequestSchema = z.strictObject({ sessionId: z.string().min(1).max(128) });
export type ShellHistoryListRequest = z.infer<typeof ShellHistoryListRequestSchema>;

/** Forgets the recorded commands of one session (metadata only; the shell and its own history are untouched). */
export const ShellHistoryClearRequestSchema = z.strictObject({
  sessionId: z.string().min(1).max(128),
  confirm: z.literal(true),
});
export type ShellHistoryClearRequest = z.infer<typeof ShellHistoryClearRequestSchema>;

export interface ShellHistoryEntry {
  /** Stable within the listing (position in the recorded log). */
  id: number;
  /** The command exactly as the shell ran it (may contain newlines). */
  command: string;
  /** Working directory when it started. */
  cwd: string;
  /** Epoch ms. */
  startedAt: number;
  /** Epoch ms; null while it runs (or if the shell ended first). */
  endedAt: number | null;
  /** Null while it runs / unknown. */
  exitCode: number | null;
}

/**
 * - `supported`: the session records its commands.
 * - `not-recorded`: the session was started before history existed, or it is not a shell session.
 * - `unsupported-shell`: its shell is not zsh (only zsh is recorded for now).
 */
export type ShellHistoryStatus = 'supported' | 'not-recorded' | 'unsupported-shell';

export interface ShellHistoryListing {
  sessionId: string;
  status: ShellHistoryStatus;
  /** Most recent first, at most SHELL_HISTORY_MAX_ENTRIES. */
  entries: ShellHistoryEntry[];
  /** True when older entries were dropped. */
  truncated: boolean;
}
