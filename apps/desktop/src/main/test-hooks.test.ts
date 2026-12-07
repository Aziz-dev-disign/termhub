import { describe, expect, it } from 'vitest';
import { agentBaseEnv, readTestHooks, TEST_HOOK_ENV_NAMES } from './test-hooks';

const ALL_HOOKS: NodeJS.ProcessEnv = {
  TERMHUB_TMUX_PATH: '/nonexistent/tmux',
  TERMHUB_GIT_PATH: '/tmp/fake-git',
  TERMHUB_AGENT_EXTRA_PATH: '/tmp/fake-agents',
  TERMHUB_AGENT_DISABLE_FALLBACK: '1',
  TERMHUB_IMPORT_SOURCE: '/tmp/dev/termhub.db',
};

describe('test hooks (Phase 10, L5)', () => {
  it('lists every TERMHUB_* hook except the socket', () => {
    expect([...TEST_HOOK_ENV_NAMES].sort()).toEqual(Object.keys(ALL_HOOKS).sort());
  });

  it('are ALL ignored when packaged', () => {
    expect(readTestHooks(true, ALL_HOOKS)).toEqual({ agentDisableFallback: false });
    const env = agentBaseEnv(true, { ...ALL_HOOKS, PATH: '/usr/bin', HOME: '/Users/x', SHELL: '/bin/zsh' });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/Users/x', SHELL: '/bin/zsh' });
  });

  it('are read in development builds', () => {
    expect(readTestHooks(false, ALL_HOOKS)).toEqual({
      tmuxPath: '/nonexistent/tmux',
      gitPath: '/tmp/fake-git',
      agentDisableFallback: true,
      importSource: '/tmp/dev/termhub.db',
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
      }),
    ).toEqual({ agentDisableFallback: false });
  });
});
