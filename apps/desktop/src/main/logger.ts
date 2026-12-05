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

/** Safe, stack-free description of an unknown thrown value. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}
