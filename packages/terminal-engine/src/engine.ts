import { stat } from 'node:fs/promises';
import path from 'node:path';
import { PtyTerminalClient } from './client';
import { createTmuxRunner, isNoServerError, isTmuxExitError, type TmuxRunner } from './tmux-cli';
import { resolveTmuxPath } from './tmux-path';
import {
  SessionNotFoundError,
  SessionNotManagedError,
  type CreateTmuxSessionOptions,
  type ManagedTmuxSession,
  type TerminalClient,
  type TerminalEngine,
  type TerminalEngineOptions,
  type TerminalSize,
  type TmuxInfo,
} from './types';
import { SAFE_TOKEN_PATTERN, SESSION_ID_PATTERN, assertValidSize } from './validation';

const DEFAULT_SOCKET_NAME = 'termhub';
const DEFAULT_SESSION_PREFIX = 'termhub_';
/** Field separator for -F formats. The session name is always the LAST field. */
const FIELD_SEP = '|';

class TmuxTerminalEngine implements TerminalEngine {
  readonly socketName: string;
  readonly sessionPrefix: string;
  private readonly explicitTmuxPath: string | undefined;
  private runnerPromise: Promise<TmuxRunner> | null = null;
  private readonly clients = new Map<string, PtyTerminalClient>();

  constructor(options: TerminalEngineOptions) {
    this.socketName = options.socketName ?? DEFAULT_SOCKET_NAME;
    this.sessionPrefix = options.sessionPrefix ?? DEFAULT_SESSION_PREFIX;
    this.explicitTmuxPath = options.tmuxPath;
    if (!SAFE_TOKEN_PATTERN.test(this.socketName)) {
      throw new TypeError(`Invalid tmux socket name: ${JSON.stringify(this.socketName)}`);
    }
    if (!SAFE_TOKEN_PATTERN.test(this.sessionPrefix)) {
      throw new TypeError(`Invalid session prefix: ${JSON.stringify(this.sessionPrefix)}`);
    }
    if (this.explicitTmuxPath !== undefined && !path.isAbsolute(this.explicitTmuxPath)) {
      throw new TypeError(`tmuxPath must be absolute: ${JSON.stringify(this.explicitTmuxPath)}`);
    }
  }

  async getTmuxInfo(): Promise<TmuxInfo> {
    const runner = await this.runner();
    const { stdout } = await runner.run(['-V']);
    const match = /^tmux\s+(?:next-)?(\S+)/.exec(stdout.trim());
    if (!match?.[1]) throw new Error(`Unexpected "tmux -V" output: ${JSON.stringify(stdout)}`);
    return { path: runner.tmuxPath, version: match[1] };
  }

  async createSession(options: CreateTmuxSessionOptions): Promise<string> {
    if (!SESSION_ID_PATTERN.test(options.id)) {
      throw new TypeError(`Invalid session id ${JSON.stringify(options.id)}: must match ${SESSION_ID_PATTERN}`);
    }
    assertValidSize({ cols: options.cols, rows: options.rows });
    await assertExistingDirectory(options.cwd);
    const command = options.command ?? [process.env.SHELL || '/bin/zsh', '-l'];
    if (command.length === 0 || command.some((arg) => typeof arg !== 'string' || arg.includes('\0'))) {
      throw new TypeError('command must be a non-empty argv array of strings');
    }
    if (command[0] === '') throw new TypeError('command[0] must not be empty');
    // tmux runs a SINGLE argument through `sh -c`; with 2+ arguments it execs
    // them directly. Wrap single-argument commands with env(1) so the argv is
    // never interpreted by a shell.
    const argv = command.length === 1 ? ['/usr/bin/env', '--', ...command] : [...command];

    const name = this.sessionPrefix + options.id;
    const runner = await this.runner();
    if (await this.hasSession(name)) {
      throw new Error(`tmux session already exists: ${name}`);
    }
    await runner.run([
      'new-session',
      '-d',
      '-s',
      name,
      '-c',
      options.cwd,
      '-x',
      String(options.cols),
      '-y',
      String(options.rows),
      '--',
      ...argv,
    ]);
    return name;
  }

  async listSessions(): Promise<ManagedTmuxSession[]> {
    const runner = await this.runner();
    const format = ['#{session_created}', '#{session_attached}', '#{session_windows}', '#{session_name}'].join(
      FIELD_SEP,
    );
    let stdout: string;
    try {
      ({ stdout } = await runner.run(['list-sessions', '-F', format]));
    } catch (error) {
      if (isNoServerError(error)) return [];
      throw error;
    }
    const sessions: ManagedTmuxSession[] = [];
    for (const line of stdout.split('\n')) {
      if (line.length === 0) continue;
      const parts = line.split(FIELD_SEP);
      if (parts.length < 4) continue;
      const [created, attached, windows] = parts;
      const name = parts.slice(3).join(FIELD_SEP);
      if (!this.isManagedName(name)) continue;
      sessions.push({
        name,
        createdAt: Number(created) * 1000,
        attachedClients: Number(attached),
        windows: Number(windows),
      });
    }
    return sessions;
  }

  async hasSession(name: string): Promise<boolean> {
    if (name.length === 0) return false;
    const runner = await this.runner();
    try {
      await runner.run(['has-session', '-t', `=${name}`]);
      return true;
    } catch (error) {
      // Exit code 1 covers "can't find session" and "no server running".
      if (isTmuxExitError(error)) return false;
      throw error;
    }
  }

  async killSession(name: string): Promise<void> {
    this.assertManaged(name);
    if (!(await this.hasSession(name))) throw new SessionNotFoundError(`tmux session not found: ${name}`);
    const runner = await this.runner();
    await runner.run(['kill-session', '-t', `=${name}`]);
  }

  async attach(name: string, size: TerminalSize): Promise<TerminalClient> {
    this.assertManaged(name);
    assertValidSize(size);
    if (!(await this.hasSession(name))) throw new SessionNotFoundError(`tmux session not found: ${name}`);
    const runner = await this.runner();
    const client = new PtyTerminalClient({
      runner,
      sessionName: name,
      size,
      onGone: (gone) => {
        this.clients.delete(gone.id);
      },
    });
    if (client.isAlive) this.clients.set(client.id, client);
    return client;
  }

  getClient(id: string): TerminalClient | undefined {
    return this.clients.get(id);
  }

  async detachAll(): Promise<void> {
    await Promise.all([...this.clients.values()].map((client) => client.detach()));
  }

  private isManagedName(name: string): boolean {
    return name.startsWith(this.sessionPrefix) && SESSION_ID_PATTERN.test(name.slice(this.sessionPrefix.length));
  }

  private assertManaged(name: string): void {
    if (!this.isManagedName(name)) {
      throw new SessionNotManagedError(`Refusing to operate on non-managed tmux session: ${JSON.stringify(name)}`);
    }
  }

  private runner(): Promise<TmuxRunner> {
    if (!this.runnerPromise) {
      const pending = (async () => {
        const tmuxPath = this.explicitTmuxPath ?? (await resolveTmuxPath());
        return createTmuxRunner(tmuxPath, this.socketName);
      })();
      // Do not cache failures: tmux may be installed while the app is running.
      pending.catch(() => {
        if (this.runnerPromise === pending) this.runnerPromise = null;
      });
      this.runnerPromise = pending;
    }
    return this.runnerPromise;
  }
}

async function assertExistingDirectory(cwd: string): Promise<void> {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) {
    throw new TypeError(`cwd must be an absolute path: ${JSON.stringify(cwd)}`);
  }
  let isDirectory = false;
  try {
    isDirectory = (await stat(cwd)).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw new Error(`cwd is not an existing directory: ${cwd}`);
}

export function createTerminalEngine(options: TerminalEngineOptions = {}): TerminalEngine {
  return new TmuxTerminalEngine(options);
}
