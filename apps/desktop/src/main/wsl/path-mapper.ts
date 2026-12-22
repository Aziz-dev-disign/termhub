import path from 'node:path';

/**
 * Windows <-> WSL path translation. Lives in Main ONLY: the Renderer sees
 * Windows paths (`C:\Users\…`, `\\wsl$\Ubuntu\home\…`) and never a Linux
 * internal path (`/home/…`, `/mnt/c/…`).
 *
 * Pure string logic (no `wslpath` process): `C:\x` -> `<automount>/c/x`, and
 * `\\wsl$\<distro>\x` / `\\wsl.localhost\<distro>\x` -> `/x`. The automount
 * root is `/mnt/` unless the distribution's /etc/wsl.conf changes it; pass the
 * real one with `automountRoot`.
 */
export class PathMappingError extends Error {
  override readonly name = 'PathMappingError';
}

export interface PathMapperOptions {
  /** Distribution name; `\\wsl$\<distro>\…` of another distribution is refused. */
  distro: string;
  /** Where Windows drives are mounted in the distribution. Default `/mnt/`. */
  automountRoot?: string;
}

const DRIVE = /^([A-Za-z]):(?:[\\/]|$)/;
const WSL_UNC = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)(?:\\(.*))?$/i;

function normalizeRoot(root: string): string {
  const withLeading = root.startsWith('/') ? root : `/${root}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export class PathMapper {
  private readonly distro: string;
  private readonly root: string;

  constructor(options: PathMapperOptions) {
    this.distro = options.distro;
    this.root = normalizeRoot(options.automountRoot ?? '/mnt/');
  }

  /** Windows path -> path inside the distribution. Throws PathMappingError. */
  toWsl(windowsPath: string): string {
    if (typeof windowsPath !== 'string' || windowsPath.length === 0 || windowsPath.includes('\0')) {
      throw new PathMappingError('The path is empty or contains a NUL character.');
    }
    // Extended-length prefix (\\?\C:\x) -> plain.
    const raw = windowsPath.startsWith('\\\\?\\') && !windowsPath.toUpperCase().startsWith('\\\\?\\UNC\\')
      ? windowsPath.slice(4)
      : windowsPath;

    const unc = WSL_UNC.exec(raw);
    if (unc) {
      if (unc[1]!.toLowerCase() !== this.distro.toLowerCase()) {
        throw new PathMappingError(`The path belongs to another WSL distribution (${unc[1]}), not ${this.distro}.`);
      }
      return this.posixNormalize(`/${(unc[2] ?? '').replace(/\\/g, '/')}`);
    }
    if (raw.startsWith('\\\\') || raw.startsWith('//')) {
      throw new PathMappingError('Network (UNC) paths are not supported; use a drive letter or a WSL path.');
    }
    const drive = DRIVE.exec(raw);
    if (drive) {
      const rest = raw.slice(2).replace(/\\/g, '/');
      return this.posixNormalize(`${this.root}${drive[1]!.toLowerCase()}${rest.startsWith('/') ? rest : `/${rest}`}`);
    }
    if (/^[A-Za-z]:/.test(raw)) throw new PathMappingError('Drive-relative paths (C:folder) are not supported.');
    throw new PathMappingError('Expected an absolute Windows path (C:\\…) or a \\\\wsl$\\<distribution>\\… path.');
  }

  /** Path inside the distribution -> Windows path the user can open. */
  toWindows(wslPath: string): string {
    if (typeof wslPath !== 'string' || !wslPath.startsWith('/') || wslPath.includes('\0')) {
      throw new PathMappingError('Expected an absolute Linux path.');
    }
    const clean = this.posixNormalize(wslPath);
    if (clean.startsWith(this.root) || clean === this.root.slice(0, -1)) {
      const rest = clean.slice(this.root.length);
      const m = /^([A-Za-z])(?:\/(.*))?$/.exec(rest);
      if (m) return `${m[1]!.toUpperCase()}:\\${(m[2] ?? '').replace(/\//g, '\\')}`;
    }
    return `\\\\wsl$\\${this.distro}${clean === '/' ? '\\' : clean.replace(/\//g, '\\')}`;
  }

  private posixNormalize(p: string): string {
    const normalized = path.posix.normalize(p);
    return normalized.length > 1 && normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
  }
}
