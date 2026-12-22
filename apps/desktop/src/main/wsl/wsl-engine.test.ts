import { describe, expect, it } from 'vitest';
import { createTerminalEngine } from '@termhub/terminal-engine';
import { prepareWslEngine, WslSetupError } from './wsl-engine';
import type { WslExec, WslExecResult } from './wsl-environment';

const res = (p: Partial<WslExecResult>): WslExecResult => ({ code: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), ...p });
const u16 = (s: string) => Buffer.from(`\uFEFF${s.replace(/\n/g, '\r\n')}`, 'utf16le');
const TABLE = '  NAME    STATE    VERSION\n* Ubuntu  Running  2\n';

describe('prepareWslEngine', () => {
  it('builds a launcher on wsl.exe --exec, trusted paths and a path mapper', async () => {
    const exec: WslExec = async (a) => (a[0] === '-l' ? res({ stdout: u16(TABLE) }) : res({ stdout: Buffer.from('tmux 3.4\n') }));
    const setup = await prepareWslEngine({ configuredDistro: null, exec });
    expect(setup.engineOptions.launcher).toMatchObject({ file: 'wsl.exe', prefixArgs: ['-d', 'Ubuntu', '--exec'] });
    expect(setup.engineOptions.trustPaths).toBe(true);
    expect(setup.engineOptions.pathMapper?.toEngine('C:\\Users\\Zoé\\app')).toBe('/mnt/c/Users/Zoé/app');
    expect(setup.engineOptions.pathMapper?.fromEngine('/home/me')).toBe('\\\\wsl$\\Ubuntu\\home\\me');
    // The engine is constructible with these options (no host-path validation of the WSL config path).
    expect(() => createTerminalEngine({ socketName: 'x', configFile: '/mnt/c/Users/a/tmux.conf', ...setup.engineOptions })).not.toThrow();
  });

  it('throws a TMUX_NOT_FOUND-class error carrying the guide when tmux is missing', async () => {
    const exec: WslExec = async (a) => (a[0] === '-l' ? res({ stdout: u16(TABLE) }) : res({ code: 127, stderr: Buffer.from('not found') }));
    const error = await prepareWslEngine({ configuredDistro: null, exec }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WslSetupError);
    expect((error as Error).name).toBe('TmuxNotFoundError');
    expect((error as WslSetupError).setup).toEqual({
      problem: 'tmux-missing',
      distro: 'Ubuntu',
      commands: ['wsl -d Ubuntu -u root -- apt-get update', 'wsl -d Ubuntu -u root -- apt-get install -y tmux'],
      installable: true,
    });
  });

  it('WSL absent gives the install command and nothing is run to install it', async () => {
    const calls: string[][] = [];
    const exec: WslExec = async (a) => {
      calls.push([...a]);
      return res({ code: null, errorCode: 'ENOENT' });
    };
    const error = (await prepareWslEngine({ configuredDistro: null, exec }).catch((e: unknown) => e)) as WslSetupError;
    expect(error.setup.problem).toBe('wsl-missing');
    expect(calls.flat().some((a) => /install/i.test(a))).toBe(false);
  });
});
