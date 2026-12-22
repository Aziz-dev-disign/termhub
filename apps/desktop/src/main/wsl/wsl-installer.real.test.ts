/**
 * Windows CI only (TERMHUB_TEST_WSL_INSTALL=<distro>): the tmux step of the
 * guided installation against a REAL wsl.exe — detection of the missing tmux,
 * `apt-get` as root through the real runner (UTF-16 output decoding included),
 * detection of the result. Needs a Debian-family distribution with tmux removed
 * by the workflow beforehand. A fresh WSL / Ubuntu installation cannot be
 * exercised on hosted runners (WSL is already set up there).
 */
import { describe, expect, it } from 'vitest';
import type { Logger } from '../logger';
import { defaultInstallRunner } from './wsl-install-runner';
import { WslInstaller } from './wsl-installer';
import { detectWslEnvironment } from './wsl-environment';

const DISTRO = process.env.TERMHUB_TEST_WSL_INSTALL;
const logger = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;

describe.skipIf(!DISTRO)('guided installation against a real wsl.exe', () => {
  it('installs the missing tmux with apt and the environment becomes ready', async () => {
    const detect = () => detectWslEnvironment({ configuredDistro: DISTRO! });
    expect(await detect()).toMatchObject({ ok: false, problem: 'tmux-missing' });

    let pending = false;
    const installer = new WslInstaller({
      runner: defaultInstallRunner,
      state: { readPendingRestart: async () => pending, writePendingRestart: async (p) => void (pending = p) },
      detect,
      windowsUser: 'runneradmin',
      logger,
      broadcast: () => undefined,
      onInstalled: async () => undefined,
    });
    await installer.start();
    await installer.idle();
    const status = await installer.getStatus();
    expect(status.message, status.log.join('\n')).toBeNull();
    expect(status.phase).toBe('done');
    expect(status.steps).toEqual([{ id: 'tmux', state: 'done' }]);
    expect(await detect()).toMatchObject({ ok: true, distro: DISTRO });
  }, 300_000);
});
