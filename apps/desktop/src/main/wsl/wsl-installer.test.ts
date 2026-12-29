import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { WslInstallStatus } from '@termhub/shared';
import type { Logger } from '../logger';
import { buildElevatedScript, createFileStateStore } from './wsl-install-runner';
import { linuxUserName, planSteps, WslInstaller, type InstallRunner, type RunResult } from './wsl-installer';
import type { WslEnvironment } from './wsl-environment';

const logger: Logger = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;
const OK: WslEnvironment = { ok: true, distro: 'Ubuntu', tmuxVersion: '3.4', wslVersion: 2 };
const missing = (problem: Extract<WslEnvironment, { ok: false }>['problem'], distro: string | null = null): WslEnvironment => ({ ok: false, problem, distro, detail: 'x.', commands: [] });

function harness(opts: { envs: WslEnvironment[]; results?: (file: string, args: readonly string[], elevated: boolean) => RunResult }) {
  const calls: { file: string; args: string[]; elevated: boolean }[] = [];
  const runner: InstallRunner = {
    async run(file, args, o) {
      calls.push({ file, args: [...args], elevated: o.elevated === true });
      o.onLine?.('line from ' + file);
      return opts.results?.(file, args, o.elevated === true) ?? { code: 0 };
    },
  };
  let pending = false;
  const envs = [...opts.envs];
  const statuses: WslInstallStatus[] = [];
  const onInstalled = vi.fn(async () => undefined);
  const installer = new WslInstaller({
    runner,
    state: { readPendingRestart: async () => pending, writePendingRestart: async (p) => void (pending = p) },
    detect: async () => envs.length > 1 ? envs.shift()! : envs[0]!,
    windowsUser: 'Zoé Martin',
    logger,
    broadcast: (s) => statuses.push(s),
    onInstalled,
  });
  return { installer, calls, statuses, onInstalled, pending: () => pending };
}

describe('planSteps / linuxUserName', () => {
  it('plans', () => {
    expect(planSteps(missing('wsl-missing') as never)).toEqual(['wsl', 'init', 'tmux']);
    expect(planSteps(missing('no-distro') as never)).toEqual(['distro', 'init', 'tmux']);
    expect(planSteps(missing('tmux-missing', 'Ubuntu') as never)).toEqual(['tmux']);
    expect(planSteps(missing('distro-unavailable', 'Ubuntu') as never)).toEqual([]);
  });
  it.each([['Zoé Martin', 'zoemartin'], ['ADMIN', 'admin'], ['root', 'termhub'], ['123', 'termhub'], ['日本', 'termhub'], ['a.b-c_d', 'ab-c_d']])('%s -> %s', (i, o) => expect(linuxUserName(i)).toBe(o));
});

describe('WslInstaller', () => {
  it('fresh machine: elevated WSL install, init with a normal user, tmux, then the engine is started', async () => {
    const h = harness({ envs: [missing('wsl-missing'), OK] });
    await h.installer.start();
    await h.installer.idle();
    const s = await h.installer.getStatus();
    expect(s.phase).toBe('done');
    expect(s.steps.map((x) => [x.id, x.state])).toEqual([['wsl', 'done'], ['init', 'done'], ['tmux', 'done']]);
    expect(h.calls[0]).toEqual({ file: 'wsl.exe', args: ['--install', '--no-launch', '-d', 'Ubuntu'], elevated: true });
    expect(h.calls.map((c) => c.file + ' ' + c.args.join(' '))).toEqual(expect.arrayContaining([
      'ubuntu.exe install --root',
      'wsl.exe -d Ubuntu -u root --exec useradd -m -s /bin/bash zoemartin',
      'ubuntu.exe config --default-user zoemartin',
    ]));
    expect(h.calls.filter((c) => c.elevated)).toHaveLength(1);
    expect(h.onInstalled).toHaveBeenCalledTimes(1);
  });

  it('only tmux missing: nothing but apt in Ubuntu, nothing elevated', async () => {
    const h = harness({ envs: [missing('tmux-missing', 'Ubuntu'), OK] });
    await h.installer.start();
    await h.installer.idle();
    expect(h.calls.map((c) => c.args.join(' '))).toEqual([
      '-d Ubuntu -u root --exec env DEBIAN_FRONTEND=noninteractive apt-get update',
      '-d Ubuntu -u root --exec env DEBIAN_FRONTEND=noninteractive apt-get install -y tmux',
    ]);
    expect(h.calls.some((c) => c.elevated)).toBe(false);
  });

  it('already fine: installs nothing', async () => {
    const h = harness({ envs: [OK] });
    await h.installer.start();
    await h.installer.idle();
    expect(h.calls).toEqual([]);
    expect((await h.installer.getStatus()).phase).toBe('done');
  });

  it('refuses what it must not touch (custom / unstartable distribution)', async () => {
    for (const env of [missing('distro-unavailable', 'Ubuntu'), missing('distro-not-found', 'Arch'), missing('tmux-missing', 'Alpine')]) {
      const h = harness({ envs: [env] });
      await h.installer.start();
      await h.installer.idle();
      expect(h.calls).toEqual([]);
      expect((await h.installer.getStatus()).phase).toBe('failed');
    }
  });

  it('exit code 3010 => restart needed, remembered, nothing else runs', async () => {
    const h = harness({ envs: [missing('wsl-missing')], results: () => ({ code: 3010 }) });
    await h.installer.start();
    await h.installer.idle();
    expect(await h.installer.getStatus()).toMatchObject({ phase: 'needs-restart', messageCode: 'restart' });
    expect(h.calls).toHaveLength(1);
    expect(h.pending()).toBe(true);
  });

  it('the first command after a fresh WSL install failing means a restart is needed', async () => {
    const h = harness({ envs: [missing('wsl-missing')], results: (f) => (f === 'ubuntu.exe' ? { code: 1 } : { code: 0 }) });
    await h.installer.start();
    await h.installer.idle();
    expect((await h.installer.getStatus()).phase).toBe('needs-restart');
    expect(h.pending()).toBe(true);
  });

  it('a restart left pending is reported at the next launch, then resumed by an explicit start', async () => {
    const h = harness({ envs: [missing('no-distro'), OK] });
    await h.installer.start(); // registers state
    await h.installer.idle();
    const second = harness({ envs: [missing('no-distro'), OK] });
    await second.installer['deps'].state.writePendingRestart(true);
    expect((await second.installer.getStatus()).phase).toBe('needs-restart');
    expect(second.calls).toEqual([]); // nothing runs by itself
    await second.installer.start();
    await second.installer.idle();
    expect((await second.installer.getStatus()).phase).toBe('done');
    expect(second.pending()).toBe(false);
  });

  it('declined UAC / failed WSL install: failed, nothing else changed', async () => {
    const h = harness({ envs: [missing('wsl-missing')], results: () => ({ code: 1 }) });
    await h.installer.start();
    await h.installer.idle();
    // wsl step failed => no restart marker unless it was the init step
    expect((await h.installer.getStatus()).phase).toBe('failed');
    expect(h.calls).toHaveLength(1);
  });

  it('apt failure is reported as a failed tmux step', async () => {
    const h = harness({ envs: [missing('tmux-missing', 'Ubuntu')], results: () => ({ code: 100 }) });
    await h.installer.start();
    await h.installer.idle();
    const s = await h.installer.getStatus();
    expect(s.phase).toBe('failed');
    // The Renderer translates the stable code; the English text stays as a fallback.
    expect(s.messageCode).toBe('step-tmux');
    expect(s.message).toMatch(/tmux could not be installed/);
    expect(s.steps[0]).toEqual({ id: 'tmux', state: 'failed' });
  });

  it('a second start while running does not run twice', async () => {
    const h = harness({ envs: [missing('tmux-missing', 'Ubuntu'), OK] });
    const a = h.installer.start();
    const b = h.installer.start();
    await Promise.all([a, b]);
    await h.installer.idle();
    expect(h.calls).toHaveLength(2);
  });

  it('sanitizes the output lines it keeps', async () => {
    const h = harness({ envs: [missing('tmux-missing', 'Ubuntu'), OK] });
    await h.installer.start();
    await h.installer.idle();
    expect((await h.installer.getStatus()).log.every((l) => !/[\u0000-\u001f]/.test(l))).toBe(true);
  });
});

describe('runner helpers', () => {
  it('quotes the elevated command for PowerShell', () => {
    expect(buildElevatedScript('wsl.exe', ['--install', '-d', "Ub'untu"])).toBe(
      "try { $p = Start-Process -FilePath 'wsl.exe' -ArgumentList '--install','-d','Ub''untu' -Verb RunAs -Wait -PassThru; exit $p.ExitCode } catch { exit 1 }",
    );
  });
  it('persists the pending restart flag', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'th-wsl-'));
    try {
      const store = createFileStateStore(path.join(dir, 'sub', 's.json'));
      expect(await store.readPendingRestart()).toBe(false);
      await store.writePendingRestart(true);
      expect(await store.readPendingRestart()).toBe(true);
      await store.writePendingRestart(false);
      expect(await store.readPendingRestart()).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
