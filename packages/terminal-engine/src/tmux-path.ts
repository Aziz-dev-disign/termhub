import { constants as fsConstants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';
import { TmuxNotFoundError } from './types';

/**
 * Fixed candidates are checked BEFORE $PATH: an Electron app launched from
 * Finder inherits a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin) that does not
 * include Homebrew.
 */
export const TMUX_FIXED_CANDIDATES: readonly string[] = [
  '/opt/homebrew/bin/tmux',
  '/usr/local/bin/tmux',
  '/usr/bin/tmux',
];

async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    await access(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Ordered, de-duplicated list of absolute candidate paths. */
export function tmuxCandidates(envPath: string | undefined = process.env.PATH): string[] {
  const fromPath = (envPath ?? '')
    .split(path.delimiter)
    .filter((dir) => dir.length > 0 && path.isAbsolute(dir))
    .map((dir) => path.join(dir, 'tmux'));
  return [...new Set([...TMUX_FIXED_CANDIDATES, ...fromPath])];
}

/** Returns the absolute path of an executable tmux binary, or throws TmuxNotFoundError. */
export async function resolveTmuxPath(): Promise<string> {
  const candidates = tmuxCandidates();
  for (const candidate of candidates) {
    if (await isExecutableFile(candidate)) return candidate;
  }
  throw new TmuxNotFoundError(
    `tmux executable not found (checked: ${candidates.join(', ')}). Install it with "brew install tmux".`,
  );
}
