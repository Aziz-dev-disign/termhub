import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXTRA_PATH_ENV,
  LOGIN_SHELL_PATH_COMMAND,
  detectShell,
  parseLoginShellPath,
  resolveAgentEnvironment,
  standardPathDirs,
} from '../src';
import { cleanProcessEnv, loginShellCommandV, makeTmpDir, writeScript } from './helpers';

describe('parseLoginShellPath', () => {
  it('extracts the value between the markers and ignores rc-file noise', () => {
    expect(parseLoginShellPath('__TERMHUB_PATH_BEGIN__/a:/b__TERMHUB_PATH_END__')).toBe('/a:/b');
    expect(parseLoginShellPath('Restored session: today\nhello\n__TERMHUB_PATH_BEGIN__/a__TERMHUB_PATH_END__\nbye')).toBe('/a');
  });
  it('returns null without both markers or with an empty value', () => {
    expect(parseLoginShellPath('')).toBeNull();
    expect(parseLoginShellPath('__TERMHUB_PATH_BEGIN__/a')).toBeNull();
    expect(parseLoginShellPath('/a__TERMHUB_PATH_END__')).toBeNull();
    expect(parseLoginShellPath('__TERMHUB_PATH_BEGIN____TERMHUB_PATH_END__')).toBeNull();
  });
  it('uses a fixed command string', () => {
    expect(LOGIN_SHELL_PATH_COMMAND).toBe(`printf '__TERMHUB_PATH_BEGIN__%s__TERMHUB_PATH_END__' "$PATH"`);
  });
});

describe('detectShell', () => {
  function shellsFile(lines: string[]): string {
    const file = path.join(makeTmpDir(), 'shells');
    fs.writeFileSync(file, lines.join('\n'));
    return file;
  }

  it('accepts $SHELL listed in /etc/shells', async () => {
    const file = shellsFile(['# comment', '/bin/bash', '/bin/zsh', '/bin/sh']);
    expect(await detectShell({ env: { SHELL: '/bin/bash' }, shellsFile: file })).toEqual({ path: '/bin/bash', kind: 'bash' });
    expect(await detectShell({ env: { SHELL: '/bin/zsh' }, shellsFile: file })).toEqual({ path: '/bin/zsh', kind: 'zsh' });
    expect(await detectShell({ env: { SHELL: '/bin/sh' }, shellsFile: file })).toEqual({ path: '/bin/sh', kind: 'other' });
  });

  it('falls back to /bin/zsh for an unlisted, relative, missing or non-executable shell', async () => {
    const dir = makeTmpDir();
    const notExec = writeScript(dir, 'fakesh', 'exit 0', 0o644);
    const missing = path.join(dir, 'nope');
    const file = shellsFile(['/bin/zsh', notExec, missing]);
    for (const SHELL of ['/bin/bash', 'bash', notExec, missing, '', undefined]) {
      expect(await detectShell({ env: { SHELL }, shellsFile: file })).toEqual({ path: '/bin/zsh', kind: 'zsh' });
    }
  });

  it('falls back when /etc/shells is unreadable', async () => {
    expect(await detectShell({ env: { SHELL: '/bin/bash' }, shellsFile: '/nonexistent/shells' })).toEqual({
      path: '/bin/zsh',
      kind: 'zsh',
    });
  });

  it('reads the real /etc/shells', async () => {
    const shell = await detectShell({ env: { SHELL: '/bin/zsh' } });
    expect(shell).toEqual({ path: '/bin/zsh', kind: 'zsh' });
  });
});

describe('resolveAgentEnvironment (fake login shells)', () => {
  it('uses the PATH printed by the login shell, keeps existing absolute dirs, dedupes', async () => {
    const dir = makeTmpDir();
    const a = path.join(dir, 'a');
    fs.mkdirSync(a);
    const b = path.join(dir, 'b');
    fs.mkdirSync(b);
    // The fake shell ignores its arguments and prints noise + a PATH between the markers.
    const shell = writeScript(
      dir,
      'fakeshell',
      `echo "noise from rc"; printf '__TERMHUB_PATH_BEGIN__%s__TERMHUB_PATH_END__' '${a}:relative/dir:${b}:${dir}/missing:${a}:/usr/bin'; echo trailing`,
    );
    const env = await resolveAgentEnvironment({ shell: { path: shell, kind: 'other' }, baseEnv: { PATH: '/bin', HOME: dir } });
    expect(env.pathDirs).toEqual([a, b, '/usr/bin']);
    expect(env.env.PATH).toBe(`${a}:${b}:/usr/bin`);
    expect(env.env.HOME).toBe(dir);
  });

  it('passes the fixed -ilc command and drops TERM_SESSION_ID', async () => {
    const dir = makeTmpDir();
    const log = path.join(dir, 'args.log');
    const shell = writeScript(
      dir,
      'fakeshell',
      `printf '%s\\n' "$@" > '${log}'; printf 'TSID=%s\\n' "\${TERM_SESSION_ID-unset}" >> '${log}'; printf '__TERMHUB_PATH_BEGIN__/usr/bin__TERMHUB_PATH_END__'`,
    );
    await resolveAgentEnvironment({
      shell: { path: shell, kind: 'other' },
      baseEnv: { PATH: '/bin', TERM_SESSION_ID: 'w0t0p0:abc' },
    });
    expect(fs.readFileSync(log, 'utf8')).toBe(`-ilc\n${LOGIN_SHELL_PATH_COMMAND}\nTSID=unset\n`);
  });

  it('falls back to process PATH + standard dirs when the shell fails', async () => {
    const dir = makeTmpDir();
    const own = path.join(dir, 'own');
    fs.mkdirSync(own);
    const shell = writeScript(dir, 'failshell', 'exit 3');
    const env = await resolveAgentEnvironment({
      shell: { path: shell, kind: 'other' },
      baseEnv: { PATH: `${own}:/bin` },
      homeDir: dir,
    });
    const expected = [own, '/bin', ...standardPathDirs(dir)].filter((d, i, all) => all.indexOf(d) === i && fs.existsSync(d));
    expect(env.pathDirs).toEqual(expected);
    expect(env.pathDirs[0]).toBe(own);
  });

  it('falls back when the shell prints no markers', async () => {
    const dir = makeTmpDir();
    const shell = writeScript(dir, 'quietshell', 'echo hello');
    const env = await resolveAgentEnvironment({ shell: { path: shell, kind: 'other' }, baseEnv: { PATH: '/usr/bin' }, homeDir: dir });
    expect(env.pathDirs[0]).toBe('/usr/bin');
    expect(env.pathDirs).toContain('/bin');
  });

  it('falls back on timeout (bounded, kills the shell)', async () => {
    const dir = makeTmpDir();
    const shell = writeScript(dir, 'hangshell', 'sleep 30');
    const started = Date.now();
    const env = await resolveAgentEnvironment({
      shell: { path: shell, kind: 'other' },
      baseEnv: { PATH: '/usr/bin' },
      timeoutMs: 300,
      homeDir: dir,
    });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(env.pathDirs[0]).toBe('/usr/bin');
  });

  it('falls back when the shell does not exist', async () => {
    const dir = makeTmpDir();
    const env = await resolveAgentEnvironment({
      shell: { path: path.join(dir, 'nope'), kind: 'other' },
      baseEnv: { PATH: '/usr/bin' },
      homeDir: dir,
    });
    expect(env.pathDirs[0]).toBe('/usr/bin');
  });

  it(`prepends ${EXTRA_PATH_ENV} (test hook), ignoring invalid entries`, async () => {
    const dir = makeTmpDir();
    const extra1 = path.join(dir, 'extra1');
    const extra2 = path.join(dir, 'extra2');
    fs.mkdirSync(extra1);
    fs.mkdirSync(extra2);
    const shell = writeScript(dir, 'fakeshell', `printf '__TERMHUB_PATH_BEGIN__/usr/bin:${extra2}__TERMHUB_PATH_END__'`);
    const env = await resolveAgentEnvironment({
      shell: { path: shell, kind: 'other' },
      baseEnv: { PATH: '/bin', [EXTRA_PATH_ENV]: `relative:${extra1}:${dir}/missing:${extra2}:${shell}` },
    });
    expect(env.pathDirs).toEqual([extra1, extra2, '/usr/bin']);
  });
});

describe('resolveAgentEnvironment (REAL login shell)', () => {
  it('resolves the user login-shell PATH, which contains the real claude directory', async () => {
    const env = await resolveAgentEnvironment({ baseEnv: { ...cleanProcessEnv(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } });
    expect(env.pathDirs.length).toBeGreaterThan(0);
    for (const dir of env.pathDirs) {
      expect(path.isAbsolute(dir)).toBe(true);
      expect(fs.statSync(dir).isDirectory()).toBe(true);
    }
    expect(new Set(env.pathDirs).size).toBe(env.pathDirs.length);
    expect(env.env.PATH).toBe(env.pathDirs.join(':'));
    const claude = loginShellCommandV('claude');
    if (claude) {
      // Minimal Finder-like PATH as base: the claude dir can only come from the login shell.
      expect(env.pathDirs).toContain(path.dirname(claude));
    } else {
      console.warn('claude not installed: skipping the claude PATH assertion');
    }
  });
});
