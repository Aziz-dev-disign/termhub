import { describe, expect, it } from 'vitest';
import { decodeWslText, detectWslEnvironment, parseDistroList, pickDistro, type WslExec, type WslExecResult } from './wsl-environment';

const u16 = (s: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s.replace(/\n/g, '\r\n'), 'utf16le')]);
const utf8 = (s: string) => Buffer.from(s, 'utf8');
const res = (p: Partial<WslExecResult>): WslExecResult => ({ code: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), ...p });

const LIST = '  NAME              STATE           VERSION\n* Ubuntu            Running         2\n  docker-desktop    Stopped         2\n  Debian            Stopped         1\n';

function fake(handlers: { list?: WslExecResult; tmux?: WslExecResult }): { exec: WslExec; calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    exec: async (args) => {
      calls.push([...args]);
      if (args[0] === '-l') return handlers.list ?? res({ stdout: u16(LIST) });
      return handlers.tmux ?? res({ stdout: utf8('tmux 3.4\n') });
    },
  };
}

describe('decodeWslText / parseDistroList', () => {
  it('decodes UTF-16LE with BOM and CRLF', () => expect(decodeWslText(u16('a\nb'))).toBe('a\nb'));
  it('decodes plain UTF-8', () => expect(decodeWslText(utf8('tmux 3.4\n'))).toBe('tmux 3.4\n'));
  it('parses the table, ignores docker-desktop, keeps the default flag', () => {
    expect(parseDistroList(decodeWslText(u16(LIST)))).toEqual([
      { name: 'Ubuntu', version: 2, isDefault: true },
      { name: 'Debian', version: 1, isDefault: false },
    ]);
  });
  it('keeps names with spaces and dashes', () => {
    expect(parseDistroList('  NAME  STATE  VERSION\n  Ubuntu-24.04   Stopped   2\n')[0]?.name).toBe('Ubuntu-24.04');
  });
});

describe('pickDistro', () => {
  const ds = parseDistroList(LIST);
  it('prefers the default Ubuntu', () => expect(pickDistro(ds, null)?.name).toBe('Ubuntu'));
  it('never guesses a non-Ubuntu distribution', () => expect(pickDistro([{ name: 'Debian', version: 2, isDefault: true }], null)).toBeNull());
  it('honours the configured one, case-insensitively', () => expect(pickDistro(ds, 'debian')?.name).toBe('Debian'));
  it('does not fall back when the configured one is missing', () => expect(pickDistro(ds, 'Arch')).toBeNull());
});

describe('detectWslEnvironment', () => {
  it('ok', async () => {
    const { exec, calls } = fake({});
    expect(await detectWslEnvironment({ exec })).toEqual({ ok: true, distro: 'Ubuntu', tmuxVersion: '3.4', wslVersion: 2 });
    expect(calls.at(-1)).toEqual(['-d', 'Ubuntu', '--exec', 'tmux', '-V']);
  });
  it('WSL absent (ENOENT)', async () => {
    const r = await detectWslEnvironment({ exec: fake({ list: res({ code: null, errorCode: 'ENOENT' }) }).exec });
    expect(r).toMatchObject({ ok: false, problem: 'wsl-missing', commands: ['wsl --install -d Ubuntu'] });
  });
  it('WSL without any distribution', async () => {
    const r = await detectWslEnvironment({ exec: fake({ list: res({ code: 1, stdout: u16('Windows Subsystem for Linux has no installed distributions.') }) }).exec });
    expect(r).toMatchObject({ ok: false, problem: 'no-distro' });
  });
  it('Ubuntu absent', async () => {
    const r = await detectWslEnvironment({ exec: fake({ list: res({ stdout: u16('  NAME  STATE  VERSION\n* Debian  Running  2\n') }) }).exec });
    expect(r).toMatchObject({ ok: false, problem: 'distro-not-found', distro: null });
  });
  it('configured distribution absent', async () => {
    const r = await detectWslEnvironment({ exec: fake({}).exec, configuredDistro: 'Arch' });
    expect(r).toMatchObject({ ok: false, problem: 'distro-not-found', distro: 'Arch' });
  });
  it('tmux absent', async () => {
    const r = await detectWslEnvironment({ exec: fake({ tmux: res({ code: 127, stderr: utf8('execvpe(tmux) failed: No such file or directory') }) }).exec });
    expect(r).toMatchObject({ ok: false, problem: 'tmux-missing', distro: 'Ubuntu' });
  });
  it('distribution that cannot start', async () => {
    const r = await detectWslEnvironment({ exec: fake({ tmux: res({ code: 1, stderr: u16('Wsl/Service/CreateInstance/E_FAIL') }) }).exec });
    expect(r).toMatchObject({ ok: false, problem: 'distro-unavailable' });
  });
  it('wsl.exe hangs / killed (no exit code)', async () => {
    const r = await detectWslEnvironment({ exec: fake({ tmux: res({ code: null }) }).exec });
    expect(r).toMatchObject({ ok: false, problem: 'distro-unavailable' });
  });
  it('falls back to -l -q when the table is unreadable', async () => {
    let n = 0;
    const exec: WslExec = async (a) => (a[0] === '-l' ? (n++ === 0 ? res({ stdout: u16('garbage') }) : res({ stdout: u16('Ubuntu\nDebian\n') })) : res({ stdout: utf8('tmux 3.3a\n') }));
    expect(await detectWslEnvironment({ exec })).toMatchObject({ ok: true, distro: 'Ubuntu', tmuxVersion: '3.3a', wslVersion: null });
  });
});
