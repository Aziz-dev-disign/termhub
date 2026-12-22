import { lstat, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, isAbsolute, resolve } from 'node:path';
import type { OpenTerminalPathResult } from '@termhub/shared';

/**
 * Extensions that could run code (or install it) when opened by the system.
 * Such files are revealed in Finder, never opened.
 */
const REVEAL_ONLY_EXTENSIONS = new Set([
  '.app', '.command', '.tool', '.terminal', '.sh', '.zsh', '.bash', '.csh', '.fish', '.pkg', '.mpkg', '.dmg',
  '.scpt', '.scptd', '.applescript', '.workflow', '.action', '.jar', '.exe', '.bat', '.cmd', '.msi', '.pl',
  '.py', '.rb', '.php', '.js', '.mjs', '.cjs', '.ts', '.jnlp', '.webloc', '.inetloc', '.url', '.fileloc', '.prefpane',
  '.saver', '.plugin', '.kext', '.service', '.xpc', '.framework', '.bundle', '.lnk', '.vbs', '.ps1', '.swift',
  // Windows: the shell would run them (WSL files are opened from Windows too).
  '.com', '.scr', '.reg', '.msc', '.hta', '.vbe', '.wsf', '.wsh', '.psm1', '.psd1', '.appx', '.msix', '.msp', '.cpl', '.gadget', '.chm', '.iso', '.vhd', '.vhdx', '.run', '.bin', '.appimage',
]);

export interface TerminalPathOpenerDeps {
  home?: () => string;
  /**
   * Windows (WSL): turns the path as the shell printed it into the Windows path
   * to open; null = refuse. Replaces the `~` expansion and the absolute check of
   * the host.
   */
  translate?: (rawPath: string) => string | null;
  /** `null` when the path does not exist. */
  inspect?: (path: string) => Promise<{ isFile: boolean; isDirectory: boolean; executable: boolean } | null>;
  openPath: (path: string) => Promise<string>;
  reveal: (path: string) => void;
}

async function defaultInspect(path: string): Promise<{ isFile: boolean; isDirectory: boolean; executable: boolean } | null> {
  try {
    // `stat` follows symlinks: a link to an executable is judged by its target.
    const info = await stat(path);
    await lstat(path);
    return { isFile: info.isFile(), isDirectory: info.isDirectory(), executable: (info.mode & 0o111) !== 0 };
  } catch {
    return null;
  }
}

/**
 * Opens a file path found in the terminal output (CLAUDE.md §7: the renderer
 * is not trusted). Only absolute paths (or `~/…`) to an existing file or
 * folder are accepted. Anything that could execute (executable bit, script,
 * app bundle, installer…) is revealed in Finder instead of opened.
 * The path is never logged.
 */
export async function openTerminalPath(rawPath: string, deps: TerminalPathOpenerDeps): Promise<OpenTerminalPathResult> {
  if (rawPath.includes('\0')) return { outcome: 'refused' };
  const expanded = deps.translate
    ? deps.translate(rawPath)
    : rawPath === '~' || rawPath.startsWith('~/')
      ? (deps.home ?? homedir)() + rawPath.slice(1)
      : rawPath;
  if (expanded === null || !isAbsolute(expanded)) return { outcome: 'refused' };
  const path = resolve(expanded);

  const info = await (deps.inspect ?? defaultInspect)(path);
  if (!info) return { outcome: 'not-found' };
  if (!info.isFile && !info.isDirectory) return { outcome: 'refused' };

  const extension = extname(path).toLowerCase();
  const risky = REVEAL_ONLY_EXTENSIONS.has(extension) || (info.isFile && info.executable);
  try {
    if (risky) {
      deps.reveal(path);
      return { outcome: 'revealed' };
    }
    const error = await deps.openPath(path);
    return { outcome: error === '' ? 'opened' : 'failed' };
  } catch {
    return { outcome: 'failed' };
  }
}
