import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  agentBaseEnv,
  createRevealRecorder,
  isLoopbackTestUrl,
  readTestHooks,
  REVEAL_FAKE_GLOBAL,
  TEST_HOOK_ENV_NAMES,
} from './test-hooks';

const SKILLS_DIR = mkdtempSync(join(tmpdir(), 'termhub-skills-hook-'));

const ALL_HOOKS: NodeJS.ProcessEnv = {
  TERMHUB_TMUX_PATH: '/nonexistent/tmux',
  TERMHUB_GIT_PATH: '/tmp/fake-git',
  TERMHUB_AGENT_EXTRA_PATH: '/tmp/fake-agents',
  TERMHUB_AGENT_DISABLE_FALLBACK: '1',
  TERMHUB_IMPORT_SOURCE: '/tmp/dev/termhub.db',
  TERMHUB_UPDATE_URL: 'http://127.0.0.1:4567/latest',
  TERMHUB_UPDATE_INITIAL_DELAY_MS: '250',
  TERMHUB_LOGIN_ITEM_FAKE: 'requires-approval',
  TERMHUB_SYSTEM_APPEARANCE_FAKE: 'light',
  TERMHUB_SYSTEM_LANGUAGES_FAKE: 'fr-FR,en-US',
  TERMHUB_REVEAL_FAKE: '1',
  TERMHUB_SKILLS_ROOTS_FAKE: SKILLS_DIR,
  TERMHUB_WSL_SETUP_FAKE: 'tmux-missing',
};

describe('test hooks (Phase 10, L5)', () => {
  it('lists every TERMHUB_* hook except the socket', () => {
    expect([...TEST_HOOK_ENV_NAMES].sort()).toEqual(Object.keys(ALL_HOOKS).sort());
  });

  it('are ALL ignored when packaged', () => {
    expect(readTestHooks(true, ALL_HOOKS)).toEqual({ agentDisableFallback: false, revealFake: false });
    const env = agentBaseEnv(true, { ...ALL_HOOKS, PATH: '/usr/bin', HOME: '/Users/x', SHELL: '/bin/zsh' });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/Users/x', SHELL: '/bin/zsh' });
  });

  it('are read in development builds', () => {
    expect(readTestHooks(false, ALL_HOOKS)).toEqual({
      tmuxPath: '/nonexistent/tmux',
      gitPath: '/tmp/fake-git',
      agentDisableFallback: true,
      importSource: '/tmp/dev/termhub.db',
      updateUrl: 'http://127.0.0.1:4567/latest',
      updateInitialDelayMs: 250,
      loginItemFake: 'requires-approval',
      systemAppearanceFake: 'light',
      systemLanguagesFake: ['fr-FR', 'en-US'],
      revealFake: true,
      wslSetupFake: 'tmux-missing',
      skillsRootsFake: {
        home: join(SKILLS_DIR, 'home'),
        etcRoot: join(SKILLS_DIR, 'etc'),
        claudeManagedRoot: join(SKILLS_DIR, 'managed'),
        codexHome: null,
      },
    });
    const env = { ...ALL_HOOKS, PATH: '/usr/bin' };
    expect(agentBaseEnv(false, env)).toBe(env);
  });

  it('empty values are unset; a relative import source is ignored', () => {
    expect(
      readTestHooks(false, {
        TERMHUB_TMUX_PATH: '',
        TERMHUB_GIT_PATH: '',
        TERMHUB_AGENT_DISABLE_FALLBACK: '0',
        TERMHUB_IMPORT_SOURCE: 'dev/termhub.db',
        TERMHUB_UPDATE_URL: '',
        TERMHUB_UPDATE_INITIAL_DELAY_MS: '',
        TERMHUB_LOGIN_ITEM_FAKE: '',
        TERMHUB_SYSTEM_APPEARANCE_FAKE: '',
        TERMHUB_SYSTEM_LANGUAGES_FAKE: '',
        TERMHUB_REVEAL_FAKE: 'yes',
        TERMHUB_SKILLS_ROOTS_FAKE: '',
      }),
    ).toEqual({ agentDisableFallback: false, revealFake: false });
  });

  it('the update endpoint hook accepts only http://127.0.0.1:<port>/ (never a remote host)', () => {
    expect(isLoopbackTestUrl('http://127.0.0.1:8080/releases/latest')).toBe(true);
    for (const bad of [
      'https://api.github.com/repos/Aziz-dev-disign/termhub/releases/latest',
      'http://localhost:8080/x',
      'http://127.0.0.1/x',
      'https://127.0.0.1:8080/x',
      'http://user:pw@127.0.0.1:8080/x',
      'http://127.0.0.1.evil.example:8080/x',
      'file:///etc/passwd',
      'not a url',
    ]) {
      expect(isLoopbackTestUrl(bad), bad).toBe(false);
      expect(readTestHooks(false, { TERMHUB_UPDATE_URL: bad }).updateUrl, bad).toBeUndefined();
    }
  });

  it('the first-check delay hook accepts only an integer in 0..600000', () => {
    expect(readTestHooks(false, { TERMHUB_UPDATE_INITIAL_DELAY_MS: '0' }).updateInitialDelayMs).toBe(0);
    for (const bad of ['-1', '1.5', '600001', 'abc', '1e3']) {
      expect(readTestHooks(false, { TERMHUB_UPDATE_INITIAL_DELAY_MS: bad }).updateInitialDelayMs, bad).toBeUndefined();
    }
  });

  it('the login item fake hook accepts only a known mode', () => {
    for (const mode of ['not-registered', 'enabled', 'requires-approval', 'not-found', 'fail'] as const) {
      expect(readTestHooks(false, { TERMHUB_LOGIN_ITEM_FAKE: mode }).loginItemFake, mode).toBe(mode);
    }
    for (const bad of ['ENABLED', 'on', 'true', 'enabled ']) {
      expect(readTestHooks(false, { TERMHUB_LOGIN_ITEM_FAKE: bad }).loginItemFake, bad).toBeUndefined();
    }
  });

  it('the system appearance fake hook accepts only dark or light', () => {
    for (const value of ['dark', 'light'] as const) {
      expect(readTestHooks(false, { TERMHUB_SYSTEM_APPEARANCE_FAKE: value }).systemAppearanceFake, value).toBe(value);
    }
    for (const bad of ['Dark', 'system', '1', 'light ']) {
      expect(readTestHooks(false, { TERMHUB_SYSTEM_APPEARANCE_FAKE: bad }).systemAppearanceFake, bad).toBeUndefined();
    }
  });

  it('the system languages fake hook keeps well-formed tags only, in order', () => {
    const read = (value: string) => readTestHooks(false, { TERMHUB_SYSTEM_LANGUAGES_FAKE: value }).systemLanguagesFake;
    expect(read('fr-FR')).toEqual(['fr-FR']);
    expect(read(' de-DE , fr , zh-Hans-CN ,en_US')).toEqual(['de-DE', 'fr', 'zh-Hans-CN', 'en_US']);
    expect(read('fr-FR,$(rm -rf),en')).toEqual(['fr-FR', 'en']);
    for (const bad of [',', ' ', 'f', 'français', '"fr"', '12-FR']) {
      expect(read(bad), bad).toBeUndefined();
    }
    expect(read(Array.from({ length: 40 }, () => 'en').join(','))).toHaveLength(16);
  });
});

describe('skills roots fake (TERMHUB_SKILLS_ROOTS_FAKE)', () => {
  it('accepts only an absolute existing directory, in unpackaged builds only', () => {
    const read = (value: string, packaged = false) =>
      readTestHooks(packaged, { TERMHUB_SKILLS_ROOTS_FAKE: value }).skillsRootsFake;
    expect(read(SKILLS_DIR)).toEqual({
      home: join(SKILLS_DIR, 'home'),
      etcRoot: join(SKILLS_DIR, 'etc'),
      claudeManagedRoot: join(SKILLS_DIR, 'managed'),
      codexHome: null,
    });
    expect(read(SKILLS_DIR, true)).toBeUndefined();
    const file = join(SKILLS_DIR, 'not-a-dir');
    writeFileSync(file, 'x');
    for (const bad of ['relative/dir', './x', join(SKILLS_DIR, 'missing'), file, '']) {
      expect(read(bad), bad).toBeUndefined();
    }
  });

  it('checks the directory with the injected probe (never trusts the value alone)', () => {
    const probed: string[] = [];
    const hooks = readTestHooks(false, { TERMHUB_SKILLS_ROOTS_FAKE: '/somewhere/fake' }, (path) => {
      probed.push(path);
      return false;
    });
    expect(hooks.skillsRootsFake).toBeUndefined();
    expect(probed).toEqual(['/somewhere/fake']);
  });
});

describe('reveal recorder (TERMHUB_REVEAL_FAKE)', () => {
  it('records revealed paths on the given global (bounded) and opens nothing', () => {
    const target: Record<string, unknown> = {};
    const reveal = createRevealRecorder(target);
    reveal('/tmp/repo/a.ts');
    reveal('/tmp/repo/b.ts');
    expect(target[REVEAL_FAKE_GLOBAL]).toEqual(['/tmp/repo/a.ts', '/tmp/repo/b.ts']);
    for (let i = 0; i < 150; i += 1) reveal(`/tmp/repo/${i}`);
    const recorded = target[REVEAL_FAKE_GLOBAL] as string[];
    expect(recorded).toHaveLength(100);
    expect(recorded.at(-1)).toBe('/tmp/repo/149');
  });
});
