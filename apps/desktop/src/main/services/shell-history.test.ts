import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ShellHistoryService } from './shell-history-service';
import { parseShellHistory } from './shell-history-parse';

const RS = '\x1e';
const US = '\x1f';
const S = (t: number, cwd: string, cmd: string) => `S${US}${t}${US}${cwd}${US}${cmd}${RS}`;
const E = (t: number, rc: number) => `E${US}${t}${US}${rc}${RS}`;

describe('parseShellHistory', () => {
  it('pairs start and end records; most recent first', () => {
    const { entries, truncated } = parseShellHistory(S(100, '/a', 'ls -la') + E(101.5, 0) + S(200, '/b', 'false') + E(201, 1) + S(300, '/c', 'sleep 99'));
    expect(truncated).toBe(false);
    expect(entries.map((e) => e.command)).toEqual(['sleep 99', 'false', 'ls -la']);
    expect(entries[0]).toMatchObject({ endedAt: null, exitCode: null, cwd: '/c', startedAt: 300_000 });
    expect(entries[1]).toMatchObject({ exitCode: 1, startedAt: 200_000, endedAt: 201_000 });
    expect(entries[2]).toMatchObject({ exitCode: 0, endedAt: 101_500 });
  });

  it('keeps multi-line commands, skips malformed records and bounds the result', () => {
    const text = 'garbage' + RS + S(1, '/a', 'echo a\necho b') + E(2, 0) + `S${US}nope${US}/x${US}cmd${RS}` + `E${US}1${US}x${RS}`;
    expect(parseShellHistory(text).entries.map((e) => e.command)).toEqual(['echo a\necho b']);
    const many = Array.from({ length: 50 }, (_, i) => S(i, '/a', `cmd ${i}`) + E(i, 0)).join('');
    const r = parseShellHistory(many, 10);
    expect(r.entries).toHaveLength(10);
    expect(r.truncated).toBe(true);
    expect(r.entries[0]?.command).toBe('cmd 49');
    expect(parseShellHistory(S(1, '/a', 'x'.repeat(9000))).entries[0]?.command).toHaveLength(4000);
  });
});

const hasZsh = (() => {
  try {
    execFileSync('/bin/zsh', ['-c', 'true']);
    return true;
  } catch {
    return false;
  }
})();

describe('ShellHistoryService', () => {
  let root: string;
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'termhub-shellhist-')));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const logger = { debug() {}, info() {}, warn() {}, error() {} } as never;
  const make = (shell: string | undefined, zdot?: string) =>
    new ShellHistoryService({ rootDir: root, sessionPrefix: 'termhub_', logger, shellPath: () => shell, ...(zdot ? { userZdotdir: () => zdot } : {}) });

  it('only records zsh shell sessions', async () => {
    expect(await make('/bin/bash').envForNewSession('abc', 'shell')).toEqual({});
    expect(await make('/bin/zsh').envForNewSession('abc', 'claude-code')).toEqual({});
    expect(await make('/bin/zsh').envForNewSession('../evil', 'shell')).toEqual({});
    expect((await make('/bin/bash').list('s1', 'termhub_abc', 'shell')).status).toBe('unsupported-shell');
    expect((await make('/bin/zsh').list('s1', 'termhub_nolog', 'shell')).status).toBe('not-recorded');
    expect((await make('/bin/zsh').list('s1', 'termhub_abc', 'claude-code')).status).toBe('not-recorded');
  });

  it.skipIf(!hasZsh)('a real zsh loads the user files unchanged, records commands and exit codes, skips leading-space commands', async () => {
    const userDir = join(root, 'userzdot');
    mkdirSync(userDir);
    writeFileSync(join(userDir, '.zshrc'), 'export TH_USER_RC=loaded\nprint -r -- "ZD=$ZDOTDIR" > "$TH_OUT"\n');
    const svc = make('/bin/zsh', userDir);
    const env = await svc.envForNewSession('sess1', 'shell');
    expect(env.ZDOTDIR).toContain('shell-integration');
    expect((statSync(env.TERMHUB_HISTORY_FILE as string).mode & 0o777).toString(8)).toBe('600');

    const out = join(root, 'out.txt');
    // Interactive run fed through stdin so preexec/precmd fire for each line.
    const input = [' echo hidden', 'echo visible', 'false', 'echo $TH_USER_RC > ' + join(root, 'rc.txt'), 'exit'].join('\n') + '\n';
    execFileSync('/bin/zsh', ['-i'], { input, env: { ...process.env, ...env, TH_OUT: out, HOME: root, TERM: 'dumb' }, stdio: ['pipe', 'ignore', 'ignore'] });
    expect(readFileSync(join(root, 'rc.txt'), 'utf8').trim()).toBe('loaded');
    // The user's ZDOTDIR is handed back after startup.
    expect(readFileSync(out, 'utf8').trim()).toBe(`ZD=${userDir}`);

    const listing = await svc.list('s1', 'termhub_sess1', 'shell');
    expect(listing.status).toBe('supported');
    const commands = listing.entries.map((e) => e.command);
    expect(commands).toContain('echo visible');
    expect(commands).toContain('false');
    expect(commands).not.toContain(' echo hidden');
    expect(commands.some((c) => c.includes('hidden'))).toBe(false);
    expect(listing.entries.find((e) => e.command === 'false')?.exitCode).toBe(1);
    expect(listing.entries.find((e) => e.command === 'echo visible')?.exitCode).toBe(0);

    await svc.clear('termhub_sess1');
    expect((await svc.list('s1', 'termhub_sess1', 'shell')).entries).toEqual([]);
    await svc.forget('termhub_sess1');
    expect((await svc.list('s1', 'termhub_sess1', 'shell')).status).toBe('not-recorded');
  });
});

describe('ShellHistoryService: WSL mode (bash / zsh behind a launcher)', () => {
  let root: string;
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'termhub-shellhist-wsl-')));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const logger = { debug() {}, info() {}, warn() {}, error() {} } as never;
  // Identity mapper (the test double of wsl.exe shares the filesystem).
  const mapper = { toWsl: (p: string) => p, toWindows: (p: string) => `W:${p}` };
  const make = (kind: 'bash' | 'zsh' | 'other', ready = true) =>
    new ShellHistoryService({
      rootDir: root,
      sessionPrefix: 'termhub_',
      logger,
      wsl: { mapper: () => (ready ? mapper : null), shell: async () => ({ path: `/bin/${kind}`, kind }) },
    });

  it('bash: env + `bash --rcfile <integration> -i`; zsh: private ZDOTDIR + login zsh; other / not ready: nothing', async () => {
    const bash = await make('bash').launchForNewSession('s1', 'shell');
    expect(bash.env.TERMHUB_HISTORY_FILE).toBe(join(root, 'shell-history', 's1.log'));
    expect(bash.command).toEqual(['/bin/bash', '--rcfile', join(root, 'shell-integration', 'bash', 'termhub.bashrc'), '-i']);
    const zsh = await make('zsh').launchForNewSession('s2', 'shell');
    expect(zsh.env.ZDOTDIR).toBe(join(root, 'shell-integration', 'zsh'));
    expect(zsh.command).toEqual(['/bin/zsh', '-l']);
    expect(await make('other').launchForNewSession('s3', 'shell')).toEqual({ env: {} });
    expect(await make('bash', false).launchForNewSession('s4', 'shell')).toEqual({ env: {} });
    expect(await make('bash').launchForNewSession('s5', 'claude-code')).toEqual({ env: {} });
    expect(await make('bash').launchForNewSession('../evil', 'shell')).toEqual({ env: {} });
  });

  it('never gives a Linux path to the Renderer: the recorded folders are mapped', async () => {
    const svc = make('bash');
    await svc.launchForNewSession('s6', 'shell');
    writeFileSync(join(root, 'shell-history', 's6.log'), S(10, '/home/me/proj', 'ls') + E(11, 0));
    const listing = await svc.list('sid', 'termhub_s6', 'shell');
    expect(listing.status).toBe('supported');
    expect(listing.entries[0]).toMatchObject({ command: 'ls', cwd: 'W:/home/me/proj' });
  });
});

const hasTmux = (() => {
  try {
    execFileSync('tmux', ['-V']);
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasTmux)('bash integration script, run by a real interactive bash', () => {
  it('records commands with their exit code, skips space-prefixed ones, and leaves the user rc loaded', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'termhub-bash-')));
    const sock = `termhub_bashtest_${process.pid}`;
    try {
      writeFileSync(join(home, '.profile'), 'export TH_PROFILE_LOADED=yes\nHISTCONTROL=ignorespace\n');
      const svc = new ShellHistoryService({
        rootDir: home,
        sessionPrefix: 'termhub_',
        logger: { debug() {}, info() {}, warn() {}, error() {} } as never,
        wsl: { mapper: () => ({ toWsl: (p) => p, toWindows: (p) => p }), shell: async () => ({ path: '/bin/bash', kind: 'bash' }) },
      });
      const launch = await svc.launchForNewSession('b1', 'shell');
      const env = Object.entries({ ...launch.env, HOME: home }).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
      execFileSync('tmux', ['-L', sock, 'new-session', '-d', '-s', 'x', '-x', '120', '-y', '30', ...env, '--', ...(launch.command ?? [])]);
      const type = (text: string) => execFileSync('tmux', ['-L', sock, 'send-keys', '-t', 'x:', '-l', text + '\r']);
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      await sleep(800);
      type('echo profile=$TH_PROFILE_LOADED');
      await sleep(400);
      type('echo hello && false');
      await sleep(400);
      type(' echo secret-with-leading-space');
      await sleep(400);
      type('true');
      await sleep(600);
      const screen = execFileSync('tmux', ['-L', sock, 'capture-pane', '-p', '-t', 'x:'], { encoding: 'utf8' });
      expect(screen).toContain('profile=yes');
      const log = readFileSync(join(home, 'shell-history', 'b1.log'), 'utf8');
      const { entries } = parseShellHistory(log);
      expect(entries.map((e) => e.command).reverse()).toEqual(['echo profile=$TH_PROFILE_LOADED', 'echo hello && false', 'true']);
      expect(entries.find((e) => e.command === 'echo hello && false')?.exitCode).toBe(1);
      expect(entries.find((e) => e.command === 'true')?.exitCode).toBe(0);
      expect(log).not.toContain('secret-with-leading-space');
    } finally {
      try {
        execFileSync('tmux', ['-L', sock, 'kill-server']);
      } catch {
        // none started
      }
      rmSync(home, { recursive: true, force: true });
    }
  }, 30_000);
});
