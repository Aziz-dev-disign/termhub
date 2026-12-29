import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { InvalidRequestError } from '../services/errors';
import type { WslExec } from './wsl-environment';
import { readStoredWslDistro, WslDistroSettingsService, WslDistroUnknownError } from './wsl-distro-settings';

const dir = mkdtempSync(path.join(tmpdir(), 'th-distro-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const utf16 = (text: string): Buffer => Buffer.from(text.replace(/\n/g, '\r\n'), 'utf16le');
const LIST = utf16('  NAME            STATE           VERSION\n* Ubuntu-24.04    Running         2\n  Debian          Stopped         2\n  Legacy          Stopped         1\n');
const exec: WslExec = async (args) => ({ code: 0, stdout: args[0] === '-l' && args[1] === '-v' ? LIST : Buffer.alloc(0), stderr: Buffer.alloc(0) });

function make(opts: { file: string; env?: string | null; startup?: string | null; active?: string | null }) {
  return new WslDistroSettingsService({
    supported: true,
    stateFile: opts.file,
    envDistro: opts.env ?? null,
    startupChoice: opts.startup ?? null,
    active: () => opts.active ?? 'Ubuntu-24.04',
    exec,
  });
}

describe('WslDistroSettingsService', () => {
  it('lists the distributions and starts automatic, no restart needed', async () => {
    const s = await make({ file: path.join(dir, 'a.json') }).get();
    expect(s.distros.map((d) => [d.name, d.version, d.isDefault])).toEqual([
      ['Ubuntu-24.04', 2, true],
      ['Debian', 2, false],
      ['Legacy', 1, false],
    ]);
    expect(s).toMatchObject({ supported: true, configured: null, lockedByEnvironment: false, active: 'Ubuntu-24.04', restartRequired: false });
  });

  it('stores an installed distribution (canonical name) and asks for a restart; null goes back to automatic', async () => {
    const file = path.join(dir, 'b.json');
    const service = make({ file });
    const chosen = await service.set({ distro: 'debian' });
    expect(chosen).toMatchObject({ configured: 'Debian', restartRequired: true });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ distro: 'Debian' });
    expect(readStoredWslDistro(file)).toBe('Debian');
    const back = await service.set({ distro: null });
    expect(back).toMatchObject({ configured: null, restartRequired: false });
    expect(readStoredWslDistro(file)).toBeNull();
  });

  it('refuses a distribution that is not installed and stores nothing', async () => {
    const file = path.join(dir, 'c.json');
    const service = make({ file });
    const error = await service.set({ distro: 'Fedora' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WslDistroUnknownError);
    expect(error).toBeInstanceOf(InvalidRequestError);
    expect(readStoredWslDistro(file)).toBeNull();
  });

  it('choosing what is already in use at startup needs no restart', async () => {
    const service = make({ file: path.join(dir, 'd.json'), startup: 'Debian', active: 'Debian' });
    expect((await service.get()).restartRequired).toBe(false);
    expect((await service.set({ distro: null })).restartRequired).toBe(true);
  });

  it('TERMHUB_WSL_DISTRO wins: locked, never asks for a restart', async () => {
    const s = await make({ file: path.join(dir, 'e.json'), env: 'Debian' }).set({ distro: 'Legacy' });
    expect(s).toMatchObject({ lockedByEnvironment: true, restartRequired: false });
  });

  it('unsupported (not Windows): nothing listed, nothing asked', async () => {
    const s = await new WslDistroSettingsService({ supported: false, stateFile: path.join(dir, 'f.json'), envDistro: null, startupChoice: null, active: () => null, exec }).get();
    expect(s).toMatchObject({ supported: false, distros: [], restartRequired: false });
  });

  it('a corrupted or hostile state file is ignored', () => {
    const file = path.join(dir, 'g.json');
    writeFileSync(file, '{"distro":"../evil; rm -rf /"}');
    expect(readStoredWslDistro(file)).toBeNull();
    writeFileSync(file, 'not json');
    expect(readStoredWslDistro(file)).toBeNull();
    expect(readStoredWslDistro(path.join(dir, 'missing.json'))).toBeNull();
  });
});
