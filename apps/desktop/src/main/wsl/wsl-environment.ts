import { execFile } from 'node:child_process';

/**
 * Detects what the Windows engine needs: wsl.exe, a distribution (Ubuntu
 * first), tmux inside it. TermHub installs NOTHING: every problem comes back
 * as a state with the commands the user can run themselves.
 * This is the only module that calls `wsl.exe` besides the tmux launcher.
 */

export type WslProblem = 'wsl-missing' | 'no-distro' | 'distro-not-found' | 'distro-unavailable' | 'tmux-missing';

export interface WslDistro {
  name: string;
  /** 1, 2, or null when `wsl -l -v` could not be read. */
  version: 1 | 2 | null;
  isDefault: boolean;
}

export type WslEnvironment =
  | { ok: true; distro: string; tmuxVersion: string; wslVersion: 1 | 2 | null }
  | { ok: false; problem: WslProblem; distro: string | null; detail: string; commands: readonly string[] };

export interface WslExecResult {
  code: number | null;
  stdout: Buffer;
  stderr: Buffer;
  /** Spawn failure (ENOENT = wsl.exe is not there). */
  errorCode?: string;
}

export type WslExec = (args: readonly string[]) => Promise<WslExecResult>;

export const WSL_EXE = 'wsl.exe';
const DETECT_TIMEOUT_MS = 20_000;

export const defaultWslExec: WslExec = (args) =>
  new Promise((resolve) => {
    execFile(
      WSL_EXE,
      [...args],
      { encoding: 'buffer', timeout: DETECT_TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr });
        const e = error as NodeJS.ErrnoException & { code?: number | string };
        resolve({
          code: typeof e.code === 'number' ? e.code : null,
          stdout,
          stderr,
          ...(typeof e.code === 'string' ? { errorCode: e.code } : {}),
        });
      },
    );
  });

/** wsl.exe management commands (`-l`, `--status`) print UTF-16LE; commands run inside Linux print UTF-8. */
export function decodeWslText(buffer: Buffer): string {
  const looksUtf16 = buffer.length >= 2 && (buffer.includes(0) || (buffer[0] === 0xff && buffer[1] === 0xfe));
  const text = looksUtf16 ? buffer.toString('utf16le') : buffer.toString('utf8');
  return text.replace(/^﻿/, '').replace(/\r/g, '');
}

const IGNORED_DISTRO = /^(docker-desktop|docker-desktop-data|rancher-desktop)/i;

/** Parses `wsl.exe -l -v`: `  NAME  STATE  VERSION`, the default one starts with `*`. */
export function parseDistroList(text: string): WslDistro[] {
  const distros: WslDistro[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\*)?\s*(\S.*?)\s{2,}(\S+)\s+([12])\s*$/.exec(line);
    if (!m || /^NAME$/i.test(m[2]!)) continue;
    if (IGNORED_DISTRO.test(m[2]!)) continue;
    distros.push({ name: m[2]!, version: m[4] === '1' ? 1 : 2, isDefault: m[1] === '*' });
  }
  return distros;
}

/** Fallback `wsl.exe -l -q`: names only. */
export function parseDistroNames(text: string): WslDistro[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^\s*\*?\s*/, '').trim())
    .filter((l) => l.length > 0 && !IGNORED_DISTRO.test(l))
    .map((name, i) => ({ name, version: null, isDefault: i === 0 }));
}

export function pickDistro(distros: readonly WslDistro[], configured: string | null): WslDistro | null {
  if (configured) return distros.find((d) => d.name.toLowerCase() === configured.toLowerCase()) ?? null;
  // Ubuntu first (decision W1), then nothing else is guessed.
  return (
    distros.find((d) => d.isDefault && /^ubuntu/i.test(d.name)) ??
    distros.find((d) => /^ubuntu/i.test(d.name)) ??
    null
  );
}

const INSTALL_WSL = ['wsl --install -d Ubuntu'] as const;
const installTmux = (distro: string): readonly string[] => [`wsl -d ${distro} -u root -- apt-get update`, `wsl -d ${distro} -u root -- apt-get install -y tmux`];

export interface DetectOptions {
  /** Distribution chosen by the user (settings / TERMHUB_WSL_DISTRO); null = automatic (Ubuntu). */
  configuredDistro?: string | null;
  exec?: WslExec;
}

export async function detectWslEnvironment(options: DetectOptions = {}): Promise<WslEnvironment> {
  const exec = options.exec ?? defaultWslExec;
  const configured = options.configuredDistro ?? null;

  const list = await exec(['-l', '-v']);
  if (list.errorCode === 'ENOENT') {
    return { ok: false, problem: 'wsl-missing', distro: null, detail: 'wsl.exe was not found: WSL is not installed.', commands: INSTALL_WSL };
  }
  let distros = list.code === 0 ? parseDistroList(decodeWslText(list.stdout)) : [];
  if (distros.length === 0) {
    const names = await exec(['-l', '-q']);
    distros = names.code === 0 ? parseDistroNames(decodeWslText(names.stdout)) : [];
  }
  if (distros.length === 0) {
    return { ok: false, problem: 'no-distro', distro: null, detail: 'WSL is installed but has no Linux distribution.', commands: INSTALL_WSL };
  }
  const distro = pickDistro(distros, configured);
  if (!distro) {
    return {
      ok: false,
      problem: 'distro-not-found',
      distro: configured,
      detail: configured
        ? `The WSL distribution "${configured}" does not exist.`
        : 'No Ubuntu distribution was found in WSL.',
      commands: INSTALL_WSL,
    };
  }

  // --exec: no shell involved. This also starts the distribution if it is stopped.
  const probe = await exec(['-d', distro.name, '--exec', 'tmux', '-V']);
  if (probe.errorCode || probe.code === null) {
    return { ok: false, problem: 'distro-unavailable', distro: distro.name, detail: `The distribution ${distro.name} could not be started.`, commands: [`wsl -d ${distro.name} --exec echo ok`] };
  }
  if (probe.code !== 0) {
    // 127 / "not found": tmux missing. Anything else on stderr from wsl.exe itself: distribution problem.
    const stderr = decodeWslText(probe.stderr);
    const startFailed = /WSL_E_|Wsl\/|not been started|is not installed|registered/i.test(stderr);
    if (startFailed) {
      return { ok: false, problem: 'distro-unavailable', distro: distro.name, detail: `The distribution ${distro.name} could not be started.`, commands: [`wsl -d ${distro.name} --exec echo ok`] };
    }
    return { ok: false, problem: 'tmux-missing', distro: distro.name, detail: `tmux is not installed in ${distro.name}.`, commands: installTmux(distro.name) };
  }
  const version = /tmux\s+(\S+)/.exec(decodeWslText(probe.stdout))?.[1];
  return { ok: true, distro: distro.name, tmuxVersion: version ?? 'unknown', wslVersion: distro.version };
}
