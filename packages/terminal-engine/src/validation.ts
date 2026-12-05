import type { TerminalSize } from './types';

/** Allowed session ids and the suffix of managed session names. */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** Socket names and session prefixes: conservative charset (no '.', ':', '/'). */
export const SAFE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const MAX_DIMENSION = 2_000;

export function assertValidSize(size: TerminalSize): void {
  const ok = (n: number): boolean => Number.isInteger(n) && n > 0 && n <= MAX_DIMENSION;
  if (!ok(size.cols) || !ok(size.rows)) {
    throw new RangeError(`Invalid terminal size ${size.cols}x${size.rows}`);
  }
}
