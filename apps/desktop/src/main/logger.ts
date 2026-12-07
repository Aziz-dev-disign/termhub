/**
 * Minimal scoped logger for the main process.
 *
 * Rule: never pass terminal data, environment variables or secrets to it.
 */
export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export function createLogger(scope: string): Logger {
  const prefix = `[termhub:${scope}]`;
  const format = (message: string, meta?: Record<string, unknown>): unknown[] =>
    meta === undefined ? [prefix, message] : [prefix, message, meta];
  return {
    info: (message, meta) => console.info(...format(message, meta)),
    warn: (message, meta) => console.warn(...format(message, meta)),
    error: (message, meta) => console.error(...format(message, meta)),
  };
}

const MAX_LOGGED_MESSAGE_LENGTH = 200;

/**
 * Phase 9 (L3): removes user data that error messages may embed before they
 * are logged: absolute and home-relative paths (folder names, the macOS user
 * name, tmux config path, working directories) become `<path>`, and a Node
 * `execFile` "Command failed: <argv>" message (full command line) is reduced
 * to "Command failed". Only the first line is kept, bounded in length.
 */
export function redactLogText(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  if (/^\s*Command failed\b/i.test(firstLine)) return 'Command failed';
  const redacted = firstLine
    // file: URLs, then absolute (/...) and home-relative (~/...) paths. A path
    // starts at the beginning or after a delimiter, so "https://x" is untouched.
    .replace(/file:\/\/\S+/gi, '<path>')
    .replace(/(^|[\s'"`=(\[{,:])~?\/(?!\/)[^\s'"`,;)\]}]*/g, '$1<path>');
  return redacted.length > MAX_LOGGED_MESSAGE_LENGTH ? `${redacted.slice(0, MAX_LOGGED_MESSAGE_LENGTH)}…` : redacted;
}

/**
 * Safe, stack-free description of an unknown thrown value for Main logs:
 * the error name, its `code` (e.g. ENOENT, SQLITE_CORRUPT) when present, and
 * a redacted message (see redactLogText). Never the raw message.
 */
export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    const codePart = typeof code === 'string' || typeof code === 'number' ? ` [${String(code)}]` : '';
    return `${err.name}${codePart}: ${redactLogText(err.message)}`;
  }
  return redactLogText(String(err));
}

/**
 * Stack frames of an error without its message (the first stack line repeats
 * the raw, unredacted message). Frames are code locations only.
 */
export function stackFrames(err: unknown): string | undefined {
  if (!(err instanceof Error) || typeof err.stack !== 'string') return undefined;
  const frames = err.stack.split('\n').filter((line) => /^\s+at\s/.test(line));
  return frames.length > 0 ? frames.join('\n') : undefined;
}
