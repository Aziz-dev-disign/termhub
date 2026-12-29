import { defineConfig } from 'vitest/config';

/**
 * Suites that drive a tmux installed on the machine running the tests. A
 * Windows host has none (tmux lives inside WSL there), so they are not run
 * on win32: the same engine is exercised through a real wsl.exe by the
 * "Windows WSL prototype" workflow (founding scenario, launcher, agents).
 */
const NEEDS_HOST_TMUX = [
  'apps/desktop/src/main/services/session-service.test.ts',
  'apps/desktop/src/main/services/session-service.agents.test.ts',
  'packages/terminal-engine/test/engine.test.ts',
  'packages/terminal-engine/test/phase3.test.ts',
  'packages/terminal-engine/test/phase4.test.ts',
  'apps/desktop/src/main/services/database-recovery.test.ts',
];

/**
 * Suites whose fixtures are POSIX-only (fake executables written as `sh`
 * scripts, file modes 0600/0700, chmod-based permission errors, process
 * groups, /bin/zsh, /Users paths). On Windows the code they cover either does
 * not exist (modes) or runs inside WSL (agents, shells), where the WSL
 * workflow exercises it. They are NOT proof that the Windows host paths work:
 * rewriting them with Windows fixtures is tracked in docs/WINDOWS_W3.md.
 */
const POSIX_FIXTURES = [
  'packages/agents/test/claude-code.test.ts',
  'packages/agents/test/codex.test.ts',
  'packages/agents/test/environment.test.ts',
  'packages/agents/test/skills.integration.test.ts',
  'packages/agents/test/skills-names.test.ts',
  'packages/agents/test/skills-analyze.test.ts',
  'packages/agents/test/quote.test.ts',
  'packages/agents/test/registry.test.ts',
  'packages/agents/test/commands-help-parse.test.ts',
  'packages/git/test/status.integration.test.ts',
  'packages/git/test/locate-client.test.ts',
  'packages/git/test/changes-engine.test.ts',
  'packages/database/test/open.test.ts',
  'packages/database/test/snapshot.test.ts',
  'packages/terminal-engine/test/tmux-cli.test.ts',
  'apps/desktop/src/main/services/database-service.test.ts',
  'apps/desktop/src/main/services/project-paths.test.ts',
  'apps/desktop/src/main/services/project-service.test.ts',
  'apps/desktop/src/main/services/tmux-config-file.test.ts',
  'apps/desktop/src/main/services/terminal-path-opener.test.ts',
  'apps/desktop/src/main/services/dev-data-import.test.ts',
  'apps/desktop/src/main/services/claude-usage-service.test.ts',
  'apps/desktop/src/main/security/app-protocol.test.ts',
];

export default defineConfig({
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/desktop/src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    exclude: process.platform === 'win32' ? ['**/node_modules/**', ...NEEDS_HOST_TMUX, ...POSIX_FIXTURES] : ['**/node_modules/**'],
    environment: 'node',
    // tmux integration tests spawn real processes: keep files sequential.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Deterministic agent detection: Codex is searched only on the PATH given
    // by each test (the real ChatGPT-bundle fallback is exercised explicitly).
    env: { TERMHUB_AGENT_DISABLE_FALLBACK: '1' },
  },
});
