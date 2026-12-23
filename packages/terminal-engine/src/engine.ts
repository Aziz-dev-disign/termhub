import { stat } from 'node:fs/promises';
import path from 'node:path';
import { ControlModeClient } from './control-client';
import { createTmuxRunner, isNoServerError, isTmuxExitError, type TmuxLauncher, type TmuxRunner } from './tmux-cli';
import { resolveTmuxPath } from './tmux-path';
import {
  SessionNotFoundError,
  SessionNotManagedError,
  type AttachOptions,
  type CreateTmuxSessionOptions,
  type EnginePathMapper,
  type ManagedTmuxSession,
  type ManagedTmuxSessionDetails,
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
const DEFAULT_HISTORY_LINES = 5_000;
const MAX_HISTORY_LINES = 50_000;
/** Max length of a command line typed with typeText (startup commands). */
const MAX_TYPED_TEXT = 4096;

class TmuxTerminalEngine implements TerminalEngine {
  readonly socketName: string;
  readonly sessionPrefix: string;
  private readonly explicitTmuxPath: string | undefined;
  private readonly configFile: string | undefined;
  private readonly launcher: TmuxLauncher | undefined;
  private readonly trustPaths: boolean;
  private readonly pathMapper: EnginePathMapper | undefined;
  private runnerPromise: Promise<TmuxRunner> | null = null;
  private readonly clients = new Map<string, ControlModeClient>();

  constructor(options: TerminalEngineOptions) {
    this.socketName = options.socketName ?? DEFAULT_SOCKET_NAME;
    this.sessionPrefix = options.sessionPrefix ?? DEFAULT_SESSION_PREFIX;
    this.explicitTmuxPath = options.tmuxPath;
    this.configFile = options.configFile;
    this.launcher = options.launcher;
    this.trustPaths = options.trustPaths === true;
    this.pathMapper = options.pathMapper;
    if (!SAFE_TOKEN_PATTERN.test(this.socketName)) {
      throw new TypeError(`Invalid tmux socket name: ${JSON.stringify(this.socketName)}`);
    }
    if (!SAFE_TOKEN_PATTERN.test(this.sessionPrefix)) {
      throw new TypeError(`Invalid session prefix: ${JSON.stringify(this.sessionPrefix)}`);
    }
    if (this.explicitTmuxPath !== undefined && !this.launcher && !path.isAbsolute(this.explicitTmuxPath)) {
      throw new TypeError(`tmuxPath must be absolute: ${JSON.stringify(this.explicitTmuxPath)}`);
    }
    if (this.configFile !== undefined && !this.trustPaths && !path.isAbsolute(this.configFile)) {
      throw new TypeError(`configFile must be absolute: ${JSON.stringify(this.configFile)}`);
    }
  }

  async isServerRunning(): Promise<boolean> {
    const runner = await this.runner();
    try {
      // Connects to an existing server only; never starts one.
      await runner.run(['list-sessions', '-F', '#{session_id}']);
      return true;
    } catch (error) {
      if (isTmuxExitError(error)) {
        // A running server with zero sessions answers "no sessions" (exit-empty off).
        return /no sessions/i.test(error.stderr) && !/no server running|error connecting/i.test(error.stderr);
      }
      throw error;
    }
  }

  async ensureServer(): Promise<void> {
    const runner = await this.runner();
    // start-server loads configFile (-f) when it starts a server. source-file
    // re-applies it to a server started earlier (e.g. with the user's
    // ~/.tmux.conf or an older TermHub config). Never kills sessions.
    // Note: with exit-empty on (default) a server without sessions exits again
    // right away; createSession() starts it on demand with the same -f.
    const args = ['start-server'];
    if (this.configFile) args.push(';', 'source-file', this.configFile);
    await runner.run(args);
  }

  async getSessionDetails(name: string): Promise<ManagedTmuxSessionDetails> {
    this.assertManaged(name);
    // display-message falls back to another session for an unknown target.
    if (!(await this.hasSession(name))) throw new SessionNotFoundError(`tmux session not found: ${name}`);
    const runner = await this.runner();
    const target = `=${name}:`;
    // Numeric fields first, the free-text command last on line 1; the pane path
    // (may contain anything, even '|' or newlines) is alone on line 2.
    const format = [
      '#{session_created}',
      '#{session_attached}',
      '#{session_windows}',
      '#{session_activity}',
      '#{pane_pid}',
      '#{pane_dead}',
      '#{pane_width}',
      '#{pane_height}',
      '#{pane_current_command}',
    ].join(FIELD_SEP);
    let stdout: string;
    try {
      ({ stdout } = await runner.run([
        'display-message', '-p', '-t', target, format,
        ';',
        'display-message', '-p', '-t', target, '#{pane_current_path}',
      ]));
    } catch (error) {
      if (isTmuxExitError(error)) throw new SessionNotFoundError(`tmux session not found: ${name}`);
      throw error;
    }
    const newline = stdout.indexOf('\n');
    if (newline < 0) throw new Error('Unexpected display-message output');
    const fields = stdout.slice(0, newline).split(FIELD_SEP);
    let paneCurrentPath = stdout.slice(newline + 1);
    if (paneCurrentPath.endsWith('\n')) paneCurrentPath = paneCurrentPath.slice(0, -1);
    if (fields.length < 9) throw new Error('Unexpected display-message output');
    const num = (i: number): number => Number(fields[i]);
    return {
      name,
      createdAt: num(0) * 1000,
      attachedClients: num(1),
      windows: num(2),
      activityAt: num(3) * 1000,
      panePid: num(4),
      paneDead: fields[5] === '1',
      width: num(6),
      height: num(7),
      paneCurrentCommand: fields.slice(8).join(FIELD_SEP),
      paneCurrentPath: this.pathMapper ? this.pathMapper.fromEngine(paneCurrentPath) : paneCurrentPath,
    };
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
    if (this.trustPaths) {
      if (typeof options.cwd !== 'string' || options.cwd.length === 0 || options.cwd.includes('\0')) throw new TypeError('cwd must be a non-empty path');
    } else await assertExistingDirectory(options.cwd);
    // Through a launcher the host's $SHELL is meaningless (a Windows process has none).
    const command = options.command ?? (this.launcher ? ['bash', '-l'] : [process.env.SHELL || '/bin/zsh', '-l']);
    if (command.length === 0 || command.some((arg) => typeof arg !== 'string' || arg.includes('\0'))) {
      throw new TypeError('command must be a non-empty argv array of strings');
    }
    if (command[0] === '') throw new TypeError('command[0] must not be empty');
    // tmux runs a SINGLE argument through `sh -c`; with 2+ arguments it execs
    // them directly. Wrap single-argument commands with env(1) so the argv is
    // never interpreted by a shell.
    const argv = command.length === 1 ? ['/usr/bin/env', '--', ...command] : [...command];

    const envArgs: string[] = [];
    for (const [key, value] of Object.entries(options.env ?? {})) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || /[\0\r\n]/.test(value)) {
        throw new TypeError(`Invalid environment variable ${JSON.stringify(key)}`);
      }
      envArgs.push('-e', `${key}=${value}`);
    }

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
      ...envArgs,
      '-c',
      this.pathMapper ? this.pathMapper.toEngine(options.cwd) : options.cwd,
      '-x',
      String(options.cols),
      '-y',
      String(options.rows),
      '--',
      ...argv,
    ]);
    await this.waitForPaneCwd(name, options.cwd);
    return name;
  }

  /**
   * tmux forks the pane's process and returns from `new-session` before that
   * child necessarily reaches its own `chdir(cwd)`: a `pane_current_path`
   * query right after creation can briefly observe the tmux SERVER's own cwd
   * instead (fork/chdir race), which it reports with no error - the wrong
   * value looks perfectly valid. Poll briefly until it settles; best-effort
   * only, never throws and never blocks longer than the bound.
   */
  private async waitForPaneCwd(name: string, expected: string): Promise<void> {
    for (let attempt = 0; attempt < 15; attempt++) {
      let details: ManagedTmuxSessionDetails;
      try {
        details = await this.getSessionDetails(name);
      } catch {
        return;
      }
      if (details.paneCurrentPath === expected) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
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

  async typeText(name: string, text: string, options: { enter?: boolean } = {}): Promise<void> {
    this.assertManaged(name);
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TYPED_TEXT) {
      throw new TypeError(`text must be a non-empty string of at most ${MAX_TYPED_TEXT} characters`);
    }
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(text)) throw new TypeError('text must not contain control characters');
    if (!(await this.hasSession(name))) throw new SessionNotFoundError(`tmux session not found: ${name}`);
    const runner = await this.runner();
    const target = `=${name}:`;
    // -l: literal keys (no key-name lookup); `--` so a leading '-' is text.
    await runner.run(['send-keys', '-t', target, '-l', '--', text]);
    if (options.enter) await runner.run(['send-keys', '-t', target, 'Enter']);
  }

  async getServerStartedAt(): Promise<number | null> {
    if (!(await this.isServerRunning())) return null;
    const runner = await this.runner();
    try {
      const { stdout } = await runner.run(['display-message', '-p', '#{start_time}']);
      const seconds = Number(stdout.trim());
      return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
    } catch (error) {
      if (isTmuxExitError(error)) return null; // server went away meanwhile
      throw error;
    }
  }

  async attach(name: string, size: TerminalSize, options: AttachOptions = {}): Promise<TerminalClient> {
    this.assertManaged(name);
    assertValidSize(size);
    const historyLines = options.historyLines ?? DEFAULT_HISTORY_LINES;
    if (!Number.isInteger(historyLines) || historyLines < 0 || historyLines > MAX_HISTORY_LINES) {
      throw new RangeError(`Invalid historyLines: ${historyLines}`);
    }
    if (!(await this.hasSession(name))) throw new SessionNotFoundError(`tmux session not found: ${name}`);
    const runner = await this.runner();
    // History, screen and modes are captured on the client's own control
    // channel, atomically with respect to its output stream (see attach-state.ts).
    const client = new ControlModeClient({
      runner,
      sessionName: name,
      size,
      includeHistory: options.includeHistory !== false && historyLines > 0,
      historyLines,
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
        // Through a launcher, tmux is resolved by the other side (PATH there).
        const tmuxPath = this.explicitTmuxPath ?? (this.launcher ? 'tmux' : await resolveTmuxPath());
        return createTmuxRunner(tmuxPath, this.socketName, this.configFile, this.launcher);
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
  if (!isDirectory) throw new Error('cwd is not an existing directory');
}

export function createTerminalEngine(options: TerminalEngineOptions = {}): TerminalEngine {
  return new TmuxTerminalEngine(options);
}
