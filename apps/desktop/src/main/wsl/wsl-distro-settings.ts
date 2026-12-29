import { readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import type { SetWslDistroRequest, WslDistroInfo, WslDistroSettings } from '@termhub/shared';
import { InvalidRequestError } from '../services/errors';
import { decodeWslText, defaultWslExec, parseDistroList, parseDistroNames, type WslExec } from './wsl-environment';

/**
 * Windows: the WSL distribution TermHub runs in. Stored as a tiny JSON file in
 * the user data folder (read once at startup). `TERMHUB_WSL_DISTRO` wins.
 * Changing it never touches a running session or any distribution: it only
 * changes where the NEXT launch looks for tmux.
 */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Maps to VALIDATION_ERROR (an unknown distribution is refused, nothing is stored). */
export class WslDistroUnknownError extends InvalidRequestError {
  constructor() {
    super('That WSL distribution is not installed.');
  }
}

/** The stored choice, or null (missing / unreadable / not a valid name). */
export function readStoredWslDistro(file: string): string | null {
  try {
    const value = (JSON.parse(readFileSync(file, 'utf8')) as { distro?: unknown }).distro;
    return typeof value === 'string' && NAME.test(value) ? value : null;
  } catch {
    return null;
  }
}

export async function writeStoredWslDistro(file: string, distro: string | null): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify({ distro }), 'utf8');
  await rename(tmp, file);
}

export async function listWslDistros(exec: WslExec = defaultWslExec): Promise<WslDistroInfo[]> {
  const list = await exec(['-l', '-v']);
  let distros = list.code === 0 ? parseDistroList(decodeWslText(list.stdout)) : [];
  if (distros.length === 0) {
    const names = await exec(['-l', '-q']);
    distros = names.code === 0 ? parseDistroNames(decodeWslText(names.stdout)) : [];
  }
  return distros.map((d) => ({ name: d.name, version: d.version, isDefault: d.isDefault }));
}

export interface WslDistroSettingsDeps {
  supported: boolean;
  stateFile: string;
  /** TERMHUB_WSL_DISTRO (already validated), or null. */
  envDistro: string | null;
  /** The distribution in use since this launch (stored choice at startup, then detection). */
  active: () => string | null;
  /** The choice read at startup (what `active` was computed from). */
  startupChoice: string | null;
  exec?: WslExec;
}

export class WslDistroSettingsService {
  private choice: string | null;

  constructor(private readonly deps: WslDistroSettingsDeps) {
    this.choice = deps.startupChoice;
  }

  async get(): Promise<WslDistroSettings> {
    const { supported, envDistro } = this.deps;
    const distros = supported ? await listWslDistros(this.deps.exec).catch(() => []) : [];
    const active = this.deps.active();
    const effective = envDistro ?? this.choice;
    return {
      supported,
      distros,
      configured: this.choice,
      lockedByEnvironment: envDistro !== null,
      active,
      restartRequired: supported && envDistro === null && (this.choice ?? '').toLowerCase() !== (this.deps.startupChoice ?? '').toLowerCase(),
    };
  }

  async set(req: SetWslDistroRequest): Promise<WslDistroSettings> {
    if (req.distro !== null) {
      const known = await listWslDistros(this.deps.exec);
      const match = known.find((d) => d.name.toLowerCase() === req.distro!.toLowerCase());
      if (!match) throw new WslDistroUnknownError();
      this.choice = match.name;
    } else {
      this.choice = null;
    }
    await writeStoredWslDistro(this.deps.stateFile, this.choice);
    return this.get();
  }
}
