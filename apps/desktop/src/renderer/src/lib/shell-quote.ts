/** Characters that never need quoting in a POSIX shell word. */
const SAFE = /^[A-Za-z0-9_\-.,:+@%/=]+$/;

/**
 * Quotes one path for a POSIX shell (zsh, bash, sh) so it can be TYPED into
 * a prompt as a single word: unchanged when safe, otherwise single-quoted
 * (`'` written as `'\''`). Control characters (newline…) are refused (null):
 * typed into a terminal they would submit the line.
 */
export function shellQuotePath(path: string): string | null {
  if (path === '' || /[\u0000-\u001f\u007f]/.test(path)) return null;
  if (SAFE.test(path)) return path;
  return `'${path.replace(/'/g, `'\\''`)}'`;
}

/** Dropped paths as typed text: each quoted, separated by spaces, with a trailing space (like Terminal.app). */
export function dropText(paths: readonly string[]): string {
  const words = paths.map(shellQuotePath).filter((w): w is string => w !== null);
  return words.length > 0 ? `${words.join(' ')} ` : '';
}
