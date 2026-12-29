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
];

export default defineConfig({
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/desktop/src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    exclude: process.platform === 'win32' ? ['**/node_modules/**', ...NEEDS_HOST_TMUX] : ['**/node_modules/**'],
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
