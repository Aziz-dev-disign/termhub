import { z } from 'zod';

/** Longest path accepted from a terminal link (PATH_MAX on macOS is 1024). */
export const TERMINAL_PATH_MAX = 1024;

/**
 * Open a file path that was detected in the terminal output (Cmd+click).
 * The path is data typed by a program: Main re-validates everything.
 */
export const OpenTerminalPathRequestSchema = z.strictObject({
  path: z.string().min(1).max(TERMINAL_PATH_MAX),
});
export type OpenTerminalPathRequest = z.infer<typeof OpenTerminalPathRequestSchema>;

/**
 * - `opened`: handed to the default application.
 * - `revealed`: shown in Finder instead (executables, scripts, app bundles
 *   and installers are never opened, so nothing can run).
 * - `not-found`: no such file or folder.
 * - `refused`: not an absolute path, or not a file or folder.
 * - `failed`: the system could not open it.
 */
export const OPEN_TERMINAL_PATH_OUTCOMES = ['opened', 'revealed', 'not-found', 'refused', 'failed'] as const;
export type OpenTerminalPathOutcome = (typeof OPEN_TERMINAL_PATH_OUTCOMES)[number];
export interface OpenTerminalPathResult {
  outcome: OpenTerminalPathOutcome;
}
