import type { PathMapper } from './path-mapper';

/**
 * A path printed by a shell running in WSL, as the Windows path to open:
 * `/mnt/c/Users/me/x` -> `C:\Users\me\x`, `/home/me/x` and `~/x` ->
 * `\\wsl$\<distro>\home\me\x`. Anything that is not absolute (or is invalid)
 * gives null: the opener then refuses it. A Windows path passes through.
 */
export function translateTerminalPath(raw: string, wsl: { mapper: Pick<PathMapper, 'toWindows'>; home: string }): string | null {
  if (/^[A-Za-z]:[\\/]/.test(raw)) return raw;
  const linux = raw === '~' ? wsl.home : raw.startsWith('~/') ? `${wsl.home.replace(/\/$/, '')}${raw.slice(1)}` : raw;
  if (!linux.startsWith('/')) return null;
  try {
    return wsl.mapper.toWindows(linux);
  } catch {
    return null;
  }
}
