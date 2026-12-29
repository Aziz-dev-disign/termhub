import type { WslInstallStatus, WslInstallStep, WslInstallStepId } from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import { isInstallable } from './wsl-engine';
import { detectWslEnvironment, type WslEnvironment } from './wsl-environment';

/**
 * Guided installation of WSL + Ubuntu + tmux (Windows). It only runs after an
 * explicit user confirmation (the IPC requires `confirm: true`), never at
 * startup, never for a distribution other than Ubuntu, and it never touches
 * existing distributions or user data:
 *
 *  wsl      `wsl --install --no-launch -d Ubuntu`, elevated (UAC) because it enables
 *           the Windows features; may require a restart of Windows (resumed by a click)
 *  distro   same command, not elevated, when WSL exists but Ubuntu does not
 *  init     `ubuntu.exe install --root` (no interactive first-run), then a regular
 *           Linux user named after the Windows account and made the default
 *  tmux     `apt-get update && apt-get install -y tmux` as root in Ubuntu
 */

export const UBUNTU = 'Ubuntu';
const WSL_INSTALL_TIMEOUT_MS = 20 * 60_000;
const STEP_TIMEOUT_MS = 10 * 60_000;
const MAX_LOG_LINES = 40;
const RESTART_EXIT_CODES = new Set([3010, 1641]);

export interface RunOptions {
  timeoutMs: number;
  onLine?: (line: string) => void;
}
export interface RunResult {
  code: number | null;
  /** Spawn failure (ENOENT...). */
  errorCode?: string;
}
/** Runs a program (argv, no shell). `elevated` triggers the UAC prompt. */
export interface InstallRunner {
  run(file: string, args: readonly string[], options: RunOptions & { elevated?: boolean }): Promise<RunResult>;
}

export interface StateStore {
  readPendingRestart(): Promise<boolean>;
  writePendingRestart(pending: boolean): Promise<void>;
}

export interface WslInstallerDeps {
  runner: InstallRunner;
  state: StateStore;
  /** Detection (injectable). Default: detectWslEnvironment. */
  detect?: () => Promise<WslEnvironment>;
  /** Windows account name, used to create the Linux user. */
  windowsUser: string;
  logger: Logger;
  broadcast: (status: WslInstallStatus) => void;
  /** After a successful installation: start the engine and reconcile. */
  onInstalled: () => Promise<unknown>;
}

const STEP_ORDER: readonly WslInstallStepId[] = ['wsl', 'distro', 'init', 'tmux'];

export function linuxUserName(windowsUser: string): string {
  const cleaned = windowsUser
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[^a-z_]+/, '')
    .slice(0, 31);
  return cleaned.length > 0 && cleaned !== 'root' ? cleaned : 'termhub';
}

const sanitizeLine = (line: string): string => line.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);

export function planSteps(env: Extract<WslEnvironment, { ok: false }>): WslInstallStepId[] {
  switch (env.problem) {
    case 'wsl-missing':
      return ['wsl', 'init', 'tmux'];
    case 'no-distro':
    case 'distro-not-found':
      return ['distro', 'init', 'tmux'];
    case 'tmux-missing':
      return ['tmux'];
    default:
      return [];
  }
}

export class WslInstaller {
  private status: WslInstallStatus = { phase: 'idle', steps: [], log: [], message: null, messageCode: null };
  private running: Promise<void> | null = null;
  private loaded = false;
  /** Distribution the steps act on: the one detected (e.g. Ubuntu-24.04), else a fresh Ubuntu. */
  private distro = UBUNTU;

  constructor(private readonly deps: WslInstallerDeps) {}

  async getStatus(): Promise<WslInstallStatus> {
    if (!this.loaded) {
      this.loaded = true;
      if (await this.deps.state.readPendingRestart().catch(() => false)) {
        this.status = { ...this.status, phase: 'needs-restart', message: RESTART_MESSAGE, messageCode: 'restart' };
      }
    }
    return this.status;
  }

  /** Starts the installation (confirmation was checked by the IPC schema). Returns the first status. */
  async start(): Promise<WslInstallStatus> {
    await this.getStatus();
    if (this.running) return this.status;
    this.set({ phase: 'running', steps: [], log: [], message: null, messageCode: null });
    this.running = this.run()
      .catch((error: unknown) => {
        this.deps.logger.error('WSL installation crashed', { error: describeError(error) });
        this.set({ phase: 'failed', message: 'The installation stopped unexpectedly. Nothing else was changed.', messageCode: 'unexpected' });
      })
      .finally(() => {
        this.running = null;
      });
    return this.status;
  }

  /** Test helper: resolves when the current run is over. */
  async idle(): Promise<void> {
    await this.running;
  }

  private set(patch: Partial<WslInstallStatus>): void {
    this.status = { ...this.status, ...patch };
    this.deps.broadcast(this.status);
  }

  private log(line: string): void {
    const clean = sanitizeLine(line);
    if (clean.length === 0) return;
    this.set({ log: [...this.status.log, clean].slice(-MAX_LOG_LINES) });
  }

  private setStep(id: WslInstallStepId, state: WslInstallStep['state']): void {
    this.set({ steps: this.status.steps.map((s) => (s.id === id ? { ...s, state } : s)) });
  }

  private detect(): Promise<WslEnvironment> {
    return (this.deps.detect ?? (() => detectWslEnvironment()))();
  }

  private async run(): Promise<void> {
    const env = await this.detect();
    if (env.ok) {
      await this.deps.state.writePendingRestart(false).catch(() => undefined);
      this.set({ phase: 'done', message: null, messageCode: null });
      await this.deps.onInstalled().catch(() => undefined);
      return;
    }
    if (!isInstallable(env)) {
      this.set({ phase: 'failed', message: 'TermHub cannot install this configuration by itself. Use the commands shown instead.', messageCode: 'unsupported' });
      return;
    }
    const plan = planSteps(env);
    this.distro = env.distro ?? UBUNTU;
    this.set({ steps: STEP_ORDER.filter((id) => plan.includes(id)).map((id) => ({ id, state: 'pending' as const })) });

    let freshWsl = false;
    for (const id of plan) {
      this.setStep(id, 'running');
      const outcome = await this.runStep(id);
      if (outcome === 'ok') {
        this.setStep(id, 'done');
        if (id === 'wsl') freshWsl = true;
        continue;
      }
      this.setStep(id, 'failed');
      // Right after enabling the Windows features, the next command fails until Windows restarts.
      if (outcome === 'restart' || (freshWsl && id === 'init')) {
        await this.deps.state.writePendingRestart(true).catch(() => undefined);
        this.set({ phase: 'needs-restart', message: RESTART_MESSAGE, messageCode: 'restart' });
      } else {
        this.set({ phase: 'failed', message: FAILURE_MESSAGES[id], messageCode: `step-${id}` });
      }
      return;
    }

    const after = await this.detect();
    if (after.ok) {
      await this.deps.state.writePendingRestart(false).catch(() => undefined);
      this.set({ phase: 'done', message: null, messageCode: null });
      await this.deps.onInstalled().catch((e: unknown) => this.deps.logger.warn('engine start after install failed', { error: describeError(e) }));
    } else {
      this.set({ phase: 'failed', message: `The installation finished but ${after.detail} Use the commands shown instead.`, messageCode: 'still-incomplete' });
    }
  }

  private async runStep(id: WslInstallStepId): Promise<'ok' | 'failed' | 'restart'> {
    const { runner, windowsUser } = this.deps;
    const distro = this.distro;
    const onLine = (line: string): void => this.log(line);
    const exec = async (file: string, args: readonly string[], timeoutMs: number, elevated = false): Promise<RunResult> => {
      this.log(`> ${file} ${args.join(' ')}`);
      return runner.run(file, args, { timeoutMs, onLine, elevated });
    };
    switch (id) {
      case 'wsl': {
        const r = await exec('wsl.exe', ['--install', '--no-launch', '-d', UBUNTU], WSL_INSTALL_TIMEOUT_MS, true);
        if (r.code !== null && RESTART_EXIT_CODES.has(r.code)) return 'restart';
        return r.code === 0 ? 'ok' : 'failed';
      }
      case 'distro': {
        const r = await exec('wsl.exe', ['--install', '--no-launch', '-d', UBUNTU], WSL_INSTALL_TIMEOUT_MS);
        return r.code === 0 ? 'ok' : 'failed';
      }
      case 'init': {
        const root = await exec('ubuntu.exe', ['install', '--root'], STEP_TIMEOUT_MS);
        if (root.code !== 0) return 'failed';
        const user = linuxUserName(windowsUser);
        // A regular account is nicer than root; failing to create it is not fatal (root stays the default).
        const created = await exec('wsl.exe', ['-d', distro, '-u', 'root', '--exec', 'useradd', '-m', '-s', '/bin/bash', user], 60_000);
        if (created.code === 0) {
          await exec('ubuntu.exe', ['config', '--default-user', user], 60_000);
        } else {
          this.log('Could not create a Linux user: the default user stays root.');
        }
        return 'ok';
      }
      case 'tmux': {
        const update = await exec('wsl.exe', ['-d', distro, '-u', 'root', '--exec', 'env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'update'], STEP_TIMEOUT_MS);
        if (update.code !== 0) return 'failed';
        const install = await exec('wsl.exe', ['-d', distro, '-u', 'root', '--exec', 'env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'install', '-y', 'tmux'], STEP_TIMEOUT_MS);
        return install.code === 0 ? 'ok' : 'failed';
      }
    }
  }
}

const RESTART_MESSAGE =
  'Windows must be restarted to finish enabling WSL. Restart Windows, reopen TermHub and click "Continue installation".';

const FAILURE_MESSAGES: Record<WslInstallStepId, string> = {
  wsl: 'WSL could not be installed (the administrator prompt was refused, virtualization is disabled, or the download failed). Nothing else was changed.',
  distro: 'Ubuntu could not be installed (check your internet connection). Nothing else was changed.',
  init: 'Ubuntu was downloaded but could not be initialized. Restart Windows and try again.',
  tmux: 'tmux could not be installed in Ubuntu (check your internet connection).',
};
