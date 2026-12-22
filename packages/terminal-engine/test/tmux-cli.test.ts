import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveExplicitTmuxPath, TMUX_NOT_FOUND_MESSAGE } from '../src/tmux-path';
import { TmuxNotFoundError } from '../src/types';
import { buildTmuxEnv, createTmuxRunner, isStrippedTmuxEnvKey, TmuxCommandError } from '../src/tmux-cli';

const dir = mkdtempSync(path.join(tmpdir(), 'termhub-tmux-cli-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('buildTmuxEnv (Phase 9, L4)', () => {
  it('strips app / dev-tool internal variables and keeps the user environment', () => {
    const env = buildTmuxEnv({
      HOME: '/Users/u',
      PATH: '/usr/bin:/bin',
      SHELL: '/bin/zsh',
      USER: 'u',
      LANG: 'fr_FR.UTF-8',
      LC_ALL: 'fr_FR.UTF-8',
      SSH_AUTH_SOCK: '/tmp/agent.sock',
      TERM_PROGRAM: 'Apple_Terminal',
      MY_OWN_VAR: 'kept',
      TMUX: '/tmp/tmux-501/default,1,0',
      TMUX_PANE: '%1',
      TERMHUB_TMUX_SOCKET: 'test',
      TERMHUB_GIT_PATH: '/x/git',
      TERMHUB_AGENT_EXTRA_PATH: '/x',
      ELECTRON_RENDERER_URL: 'http://localhost:5173',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--require /x/hook.js',
      NODE_ENV: 'development',
      npm_config_registry: 'https://registry.npmjs.org/',
      npm_lifecycle_event: 'dev',
      INIT_CWD: '/repo',
      VITE_SOMETHING: 'x',
      VSCODE_GIT_IPC_HANDLE: '/tmp/vscode.sock',
      UNDEFINED_VAR: undefined,
    });
    expect(env).toEqual({
      HOME: '/Users/u',
      PATH: '/usr/bin:/bin',
      SHELL: '/bin/zsh',
      USER: 'u',
      LANG: 'fr_FR.UTF-8',
      LC_ALL: 'fr_FR.UTF-8',
      SSH_AUTH_SOCK: '/tmp/agent.sock',
      TERM_PROGRAM: 'Apple_Terminal',
      MY_OWN_VAR: 'kept',
      TERM: 'xterm-256color',
    });
  });

  it('defaults LANG to a UTF-8 locale', () => {
    expect(buildTmuxEnv({ HOME: '/h' }).LANG).toBe('en_US.UTF-8');
    expect(isStrippedTmuxEnvKey('Termhub_x')).toBe(true);
    expect(isStrippedTmuxEnvKey('NODE_PATH_EXTRA')).toBe(false);
  });
});

describe('TmuxCommandError message (Phase 9, L3)', () => {
  it('never embeds the argv (Node "Command failed: …") when tmux fails without stderr', async () => {
    const fake = path.join(dir, 'fake-tmux');
    writeFileSync(fake, '#!/bin/sh\nexit 3\n');
    chmodSync(fake, 0o755);
    const runner = createTmuxRunner(fake, 'sock', path.join(dir, 'secret-config.conf'));
    const err = await runner.run(['new-session', '-c', '/Users/alice/private', '--', '/bin/zsh', '-l']).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TmuxCommandError);
    const message = (err as TmuxCommandError).message;
    expect(message).toBe('tmux new-session failed: exit code 3');
    expect(message).not.toContain('/');
  });

  it('uses the first stderr line when there is one', async () => {
    const fake = path.join(dir, 'fake-tmux-stderr');
    writeFileSync(fake, '#!/bin/sh\necho "no server running on /private/tmp/tmux-501/sock" >&2\necho second >&2\nexit 1\n');
    chmodSync(fake, 0o755);
    const err = await createTmuxRunner(fake, 'sock').run(['list-sessions']).catch((e: unknown) => e);
    expect((err as TmuxCommandError).message).toBe('tmux list-sessions failed: no server running on /private/tmp/tmux-501/sock');
    expect((err as TmuxCommandError).stderr).toContain('second');
  });

  it('a missing executable is reported without its path', async () => {
    const err = await createTmuxRunner(path.join(dir, 'missing'), 'sock').run(['-V']).catch((e: unknown) => e);
    expect((err as TmuxCommandError).message).toBe('tmux -V failed: could not be run');
  });
});

describe('TmuxNotFoundError message (Phase 9, Info)', () => {
  it('is fixed and lists no directory', () => {
    expect(TMUX_NOT_FOUND_MESSAGE).not.toMatch(/\//);
  });
});

describe('resolveExplicitTmuxPath (test hook TERMHUB_TMUX_PATH)', () => {
  it('accepts an absolute executable file, else TmuxNotFoundError (never a later spawn error)', async () => {
    const exe = path.join(dir, 'tmux-ok');
    writeFileSync(exe, '#!/bin/sh\nexit 0\n');
    chmodSync(exe, 0o755);
    await expect(resolveExplicitTmuxPath(exe)).resolves.toBe(exe);
    const notExec = path.join(dir, 'tmux-noexec');
    writeFileSync(notExec, 'x');
    chmodSync(notExec, 0o644);
    for (const bad of [path.join(dir, 'missing', 'tmux'), notExec, dir, 'tmux', 'relative/tmux']) {
      await expect(resolveExplicitTmuxPath(bad)).rejects.toBeInstanceOf(TmuxNotFoundError);
    }
    await expect(resolveExplicitTmuxPath(path.join(dir, 'missing'))).rejects.toThrow(TMUX_NOT_FOUND_MESSAGE);
  });
});

describe('TmuxLauncher (spawnSpec)', () => {
  it('wraps the tmux command line without a shell and sets the inner environment through env(1)', async () => {
    const { createTmuxRunner } = await import('../src/tmux-cli');
    const runner = createTmuxRunner('tmux', 'sock', '/mnt/c/a b/tmux.conf', {
      file: 'wsl.exe',
      prefixArgs: ['-d', 'Ubuntu', '--exec'],
      innerEnv: { TERM: 'xterm-256color', LANG: 'C.UTF-8' },
    });
    expect(runner.spawnSpec(['-C', 'attach-session', '-t', '=x'])).toMatchObject({
      file: 'wsl.exe',
      args: ['-d', 'Ubuntu', '--exec', 'env', 'TERM=xterm-256color', 'LANG=C.UTF-8', 'tmux', '-L', 'sock', '-f', '/mnt/c/a b/tmux.conf', '-u', '-C', 'attach-session', '-t', '=x'],
    });
  });

  it('without a launcher the command line is the plain tmux one', async () => {
    const { createTmuxRunner } = await import('../src/tmux-cli');
    const spec = createTmuxRunner('/usr/bin/tmux', 'sock').spawnSpec(['ls']);
    expect(spec.file).toBe('/usr/bin/tmux');
    expect(spec.args).toEqual(['-L', 'sock', '-u', 'ls']);
  });
});
